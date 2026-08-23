import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

export const PTT_HELPER_PORT = 17823

const KEY_TO_VK = {
  Space: 0x20,
  Enter: 0x0d,
  NumpadEnter: 0x0d,
  Tab: 0x09,
  Escape: 0x1b,
  Backspace: 0x08,
  ShiftLeft: 0xa0,
  ShiftRight: 0xa1,
  ControlLeft: 0xa2,
  ControlRight: 0xa3,
  AltLeft: 0xa4,
  AltRight: 0xa5,
  MetaLeft: 0x5b,
  MetaRight: 0x5c,
  CapsLock: 0x14,
  Pause: 0x13,
  ScrollLock: 0x91,
  Insert: 0x2d,
  Delete: 0x2e,
  Home: 0x24,
  End: 0x23,
  PageUp: 0x21,
  PageDown: 0x22,
  ArrowLeft: 0x25,
  ArrowUp: 0x26,
  ArrowRight: 0x27,
  ArrowDown: 0x28,
  ContextMenu: 0x5d,
  Minus: 0xbd,
  Equal: 0xbb,
  BracketLeft: 0xdb,
  BracketRight: 0xdd,
  Backslash: 0xdc,
  Semicolon: 0xba,
  Quote: 0xde,
  Backquote: 0xc0,
  Comma: 0xbc,
  Period: 0xbe,
  Slash: 0xbf,
  IntlBackslash: 0xe2,
  NumpadMultiply: 0x6a,
  NumpadAdd: 0x6b,
  NumpadSubtract: 0x6d,
  NumpadDecimal: 0x6e,
  NumpadDivide: 0x6f,
  Numpad0: 0x60,
  Numpad1: 0x61,
  Numpad2: 0x62,
  Numpad3: 0x63,
  Numpad4: 0x64,
  Numpad5: 0x65,
  Numpad6: 0x66,
  Numpad7: 0x67,
  Numpad8: 0x68,
  Numpad9: 0x69,
}

for (let i = 0; i < 26; i += 1) {
  KEY_TO_VK[`Key${String.fromCharCode(65 + i)}`] = 0x41 + i
}
for (let i = 0; i < 10; i += 1) {
  KEY_TO_VK[`Digit${i}`] = 0x30 + i
}
for (let i = 1; i <= 24; i += 1) {
  KEY_TO_VK[`F${i}`] = 0x6f + i
}

const HOOK_CS = `
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;

public static class GibddPttHook {
  private const int WH_KEYBOARD_LL = 13;
  private const int WM_KEYDOWN = 0x0100;
  private const int WM_KEYUP = 0x0101;
  private const int WM_SYSKEYDOWN = 0x0104;
  private const int WM_SYSKEYUP = 0x0105;
  private static IntPtr _hook = IntPtr.Zero;
  private static LowLevelProc _proc;
  private delegate IntPtr LowLevelProc(int nCode, IntPtr wParam, IntPtr lParam);

  [StructLayout(LayoutKind.Sequential)]
  private struct KBDLLHOOKSTRUCT {
    public uint vkCode;
    public uint scanCode;
    public uint flags;
    public uint time;
    public UIntPtr dwExtraInfo;
  }

  [StructLayout(LayoutKind.Sequential)]
  private struct MSG {
    public IntPtr hwnd;
    public uint message;
    public UIntPtr wParam;
    public IntPtr lParam;
    public uint time;
    public int ptX;
    public int ptY;
  }

  [DllImport("user32.dll", SetLastError = true)]
  private static extern IntPtr SetWindowsHookEx(int idHook, LowLevelProc lpfn, IntPtr hMod, uint dwThreadId);
  [DllImport("user32.dll")]
  private static extern bool UnhookWindowsHookEx(IntPtr hhk);
  [DllImport("user32.dll")]
  private static extern IntPtr CallNextHookEx(IntPtr hhk, int nCode, IntPtr wParam, IntPtr lParam);
  [DllImport("kernel32.dll", CharSet = CharSet.Auto)]
  private static extern IntPtr GetModuleHandle(string lpModuleName);
  [DllImport("user32.dll")]
  private static extern int GetMessage(out MSG lpMsg, IntPtr hWnd, uint wMsgFilterMin, uint wMsgFilterMax);
  [DllImport("user32.dll")]
  private static extern bool TranslateMessage(ref MSG lpMsg);
  [DllImport("user32.dll")]
  private static extern IntPtr DispatchMessage(ref MSG lpMsg);

  private static IntPtr HookProc(int nCode, IntPtr wParam, IntPtr lParam) {
    if (nCode >= 0) {
      int msg = wParam.ToInt32();
      KBDLLHOOKSTRUCT info = (KBDLLHOOKSTRUCT)Marshal.PtrToStructure(lParam, typeof(KBDLLHOOKSTRUCT));
      bool up = msg == WM_KEYUP || msg == WM_SYSKEYUP;
      bool down = msg == WM_KEYDOWN || msg == WM_SYSKEYDOWN;
      if (down || up) {
        Console.WriteLine((up ? "U " : "D ") + info.vkCode);
        Console.Out.Flush();
      }
    }
    return CallNextHookEx(_hook, nCode, wParam, lParam);
  }

  public static void Run() {
    _proc = HookProc;
    using (Process curProcess = Process.GetCurrentProcess())
    using (ProcessModule curModule = curProcess.MainModule) {
      _hook = SetWindowsHookEx(WH_KEYBOARD_LL, _proc, GetModuleHandle(curModule.ModuleName), 0);
    }
    if (_hook == IntPtr.Zero) {
      Console.Error.WriteLine("HOOK_FAIL");
      Environment.Exit(1);
    }
    MSG msg;
    while (GetMessage(out msg, IntPtr.Zero, 0, 0) > 0) {
      TranslateMessage(ref msg);
      DispatchMessage(ref msg);
    }
    if (_hook != IntPtr.Zero) UnhookWindowsHookEx(_hook);
  }
}
`

let bootPromise

function codeToVk(code) {
  return KEY_TO_VK[String(code || '')] || 0
}

function writeCors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS')
}

export function startPttHelperServer() {
  if (!bootPromise) bootPromise = createHelper()
  return bootPromise
}

function createHelper() {
  if (process.platform !== 'win32') {
    console.warn('Фоновая рация работает только в Windows')
    return Promise.resolve(false)
  }

  const clients = new Set()
  const held = new Set()

  function broadcast(vk, kind) {
    for (const client of clients) {
      if (client.vk && client.vk === vk) {
        client.res.write(`data: ${kind}\n\n`)
      }
    }
  }

  const server = http.createServer((req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    writeCors(res)
    if (req.method === 'OPTIONS') {
      res.writeHead(204)
      res.end()
      return
    }
    if (url.pathname === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ ok: true }))
      return
    }
    if (url.pathname === '/events') {
      const vk = codeToVk(url.searchParams.get('code') || '')
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
      })
      res.write(': ready\n\n')
      const client = { res, vk }
      clients.add(client)
      req.on('close', () => clients.delete(client))
      return
    }
    res.writeHead(404)
    res.end()
  })

  return new Promise((resolve) => {
    server.on('error', (err) => {
      if (err.code === 'EADDRINUSE') {
        resolve(true)
        return
      }
      console.error('Фоновая рация:', err.message)
      resolve(false)
    })
    server.listen(PTT_HELPER_PORT, '127.0.0.1', () => {
      console.log(`Фоновая рация: http://127.0.0.1:${PTT_HELPER_PORT}`)
      launchHook((line) => {
        const [kind, raw] = String(line).trim().split(/\s+/)
        const vk = Number(raw)
        if (!vk) return
        if (kind === 'D') {
          if (held.has(vk)) return
          held.add(vk)
          broadcast(vk, 'down')
          return
        }
        if (kind === 'U') {
          held.delete(vk)
          broadcast(vk, 'up')
        }
      })
      setInterval(() => {
        for (const client of clients) client.res.write(': ping\n\n')
      }, 15000)
      resolve(true)
    })
  })
}

function launchHook(onLine) {
  const scriptPath = path.join(os.tmpdir(), 'gibdd-ptt-hook.ps1')
  const ps = [
    "$ErrorActionPreference = 'Stop'",
    "Add-Type -TypeDefinition @'",
    HOOK_CS.trim(),
    "'@",
    '[GibddPttHook]::Run()',
    '',
  ].join('\r\n')
  fs.writeFileSync(scriptPath, `\uFEFF${ps}`, 'utf8')
  const child = spawn(
    'powershell.exe',
    ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptPath],
    { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] },
  )
  let buf = ''
  child.stdout.setEncoding('utf8')
  child.stdout.on('data', (chunk) => {
    buf += chunk
    const lines = buf.split(/\r?\n/)
    buf = lines.pop() || ''
    for (const line of lines) onLine(line)
  })
  child.stderr.setEncoding('utf8')
  child.stderr.on('data', (chunk) => {
    const text = String(chunk).trim()
    if (text) console.error('Фоновая рация (hook):', text)
  })
  child.on('exit', (code) => {
    console.error('Фоновая рация: перехват клавиш остановился', code)
  })
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) startPttHelperServer()
