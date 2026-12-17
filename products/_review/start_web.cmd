@echo off
rem Visual-check web app: the project's own Vite dev server on port 5174 (no config changes).
cd /d F:\vortex\client
npm run dev -- --port 5174 --strictPort > F:\vortex\products\_review\logs\vite_5174.txt 2>&1
