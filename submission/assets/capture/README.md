Takes the ten dashboard pictures (`fig-trace`, `s-dashboard`, `s-operations`, `s-case`, `s-presenter`, `s-trace`, `s-chain`, `s-override`, `s-city3d`, `s-fairness`, all PNG, light mode) and the silent `demo-clip.mp4` in the folder above. The data is simulated and Laya runs in mock mode.

1. First time only: `cd dashboard/e2e && npm install && npx playwright install chromium`. The clip also needs `ffmpeg` and `ffprobe` on the PATH.
2. Start a throwaway server (not port 8200, and not a database you want to keep: the script resets the simulation of the server it talks to). The files here were made with:
   `JEVCITY_FEED_MODE=mock JEVCITY_RATE_LIMIT=0 JEVCITY_AUDIT_PATH=/tmp/jevcity-shots/audit.db uv run uvicorn jevcity.api.app:app --no-proxy-headers --host 127.0.0.1 --port 18260`
   A copy of an older audit database at that path gives the Fairness page its counts.
3. `node submission/assets/capture/capture.mjs` for everything, or add `shots` or `clip`. `BASE` (default `http://127.0.0.1:18260`) and `OUT` (default: the folder above) change the server and the output folder.
4. The script drives the real UI and the public API only. It checks that the server is in mock mode, that the Karachi report is held, and that the clip has H.264 video, no audio, 90 to 110 seconds and under 8 MB. The caption bar of the clip is added by ffmpeg below the page.
