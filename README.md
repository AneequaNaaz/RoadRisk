# RoadRisk 3.0
Requires Node.js 24+, internet for map/routing, and npm. In PowerShell from this folder:

```powershell
npm install
$env:ADMIN_PASSWORD = 'choose-a-strong-password'
npm start
```
Open http://localhost:3000. Register a citizen account to submit/confirm hazards. Authority dashboard uses the configured admin password. Select a status, add a note and photo, then save; Fixed requires evidence. Existing SQLite reports are retained if you copy your old roadrisk.db and uploads folder before starting. New tables are created automatically. Back up both together.

Route analysis: search for each place and select a matching address, use GPS for the start, or pick points on the map. Search uses public Nominatim (India only, explicit search rather than live autocomplete); the public OSRM demo service returns driving routes. Coordinates are sent to that service; internet and service availability are required. The lowest sum of reported hazard scores within 100m is shown, not a guarantee of safety. No nearby alerts are implemented.

## Optional trained pothole detector
The included Python service runs actual YOLO inference when supplied with a trained pothole-specific Ultralytics-compatible weights file whose class is named `pothole`. No trained weights or dataset are bundled; generic COCO weights are not suitable. Obtain or train appropriate weights separately. In a second PowerShell terminal:

```powershell
cd model
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
$env:POTHOLE_WEIGHTS = 'C:\path\to\best.pt'
.\.venv\Scripts\python.exe app.py
```
Before starting Node, set `$env:POTHOLE_MODEL_URL = 'http://127.0.0.1:5001/detect'`. Without this, the frontend explicitly labels its original heuristic fallback. Model confidence is not physical severity. A remote model can also implement the same JSON contract (base64 image input, predictions array with label and confidence); optional POTHOLE_MODEL_KEY is sent as bearer token. Do not expose the local Python service publicly.

## Tests and limitations
`npm test` runs pure algorithm tests. Full browser/API testing requires installed dependencies. Citizen email ownership is not verified; multiple accounts can still manipulate reports. Admin is a shared password, sessions and IP limits are in memory, and SQLite/ranking are intended for a small prototype. Use HTTPS, verified accounts, persistent rate limits, moderation, backups and a production routing service before public deployment. Existing legacy report counts are not retroactively linked to accounts.

Login is required for dashboard data and report APIs. Uploaded images remain accessible to anyone with their exact URL. My activity includes reports and confirmations linked to the account. Public map and routing services require internet; use dedicated providers for production.
