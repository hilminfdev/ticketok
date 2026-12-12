@echo off
cd /d "%~dp0"
echo Pushing Ticketok to GitHub...
git add -A
git commit -m "Update Ticketok"
git push
echo.
pause
