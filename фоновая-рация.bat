@echo off
cd /d "%~dp0"
title Фоновая рация ГИБДД
echo Рация в фоне: окно можно свернуть, клавиша будет работать в играх.
echo Не закрывайте это окно, пока говорите из других программ.
echo.
node server/ptt-helper.js
if errorlevel 1 pause
