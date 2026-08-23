#!/bin/sh
set -e
npm install
npm rebuild sqlite3 --build-from-source
npm run build
