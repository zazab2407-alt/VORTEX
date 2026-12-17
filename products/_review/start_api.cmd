@echo off
rem Visual-check API: the throwaway database only (vortex_visual_check). Nothing else is touched.
set MONGO_URI=mongodb://127.0.0.1:27017/vortex_visual_check
set PORT=5055
cd /d F:\vortex\server
node src\index.js > F:\vortex\products\_review\logs\api_visual.txt 2>&1
