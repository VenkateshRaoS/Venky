# SGPPL-2 Cricket Auction

Use a fresh database for this edition. Earlier local browser records and older auction databases are not imported. Do not start the new server against the old database.

## Start locally on Windows

Install Node.js 22 or 24 and start Docker Desktop. Open PowerShell in the project folder.

```powershell
npm ci
docker compose up -d --wait
Copy-Item .env.example .env
notepad .env
```

On the first run set ADMIN_PASSWORD to a unique random password of at least 12 characters. Keep the .env file private. Run `npm start` and open [Admin](http://127.0.0.1:3000/admin.html). The local server listens only on this computer. The single-node MongoDB replica set enables transactions. Redis is unnecessary for this edition.

## Registration

Share only the website root or /register.html once deployed. Leave REGISTRATION_OPEN=false until rehearsed. Place three verified PNG images in public/scanner1.png, public/scanner2.png and public/scanner3.png on the server, set REGISTRATION_OPEN=true and restart. Verify each payee on a phone first. The QR files are intentionally ignored by Git and must be provisioned separately when deploying. These images are visible to anyone who visits the site.

Players submit their details, photo, UTR and payment screenshot. In Registration, paste the reference from the incoming bank or UPI payment. Verify the amount in the bank app first. This is an exact reference match after trimming outer spaces and converting letters to uppercase. There is no bank integration. Pending, rejected and removed entries reserve the UTR. Resolve any disputed reference with the organiser before accepting that player. Use a separate test database for rehearsals.

Add player accepts cash independently of the online form. Assign a unique 6–40 character alphanumeric receipt number. Search and filter the roster on the admin page. Removal archives the entry and keeps its reference. Limit access to backups and set a retention schedule for the private media collection and archived details.

## Run the auction

1. Rename the eight teams with the pencil controls. Each starts with ₹15,000 and can buy 25 players.
2. Open the projector from Auction. Use the laptop's extended screen with only the display window visible. Keep the signed-in browser under operator control. The display token grants read-only access for up to six hours. Admin login lasts up to 12 hours. Logout or a server restart revokes both.
3. Choose a confirmed player and press Start player. Tap the bidding team once per bid. The amount starts at ₹50 and rises by ₹50 through ₹500, then ₹100. The highest bidder cannot bid against itself. Undo bid corrects the latest bid.
4. Press Sold to charge the leading team. Use Unsold when there are no bids. Filter UNSOLD and select Requeue individually for round two. Undo sale returns the player to the queue and restores the purse. View details shows prior rounds.
5. Pause during connection loss. Refresh and reconcile the latest accepted bid before continuing. Back up the database before the event and after each round.

## Checks and deployment

`npm test` runs the rules tests. To include the full registration and bidding test, set TEST_MONGODB_URI to a disposable local replica set connection before running the tests. It creates and drops a unique test database. Never use production credentials for tests.

For a hosted pilot use one HTTPS Node service, npm ci, npm start, NODE_ENV=production, an isolated Atlas database URI with a database name, and private admin environment variables. Configure TRUST_PROXY_HOPS only for a known fixed reverse proxy path. Sessions and rate limits are process-local. Set upload limits on the proxy, restrict database access, monitor storage and back up the database including media. Test the actual venue connection, QR codes, restart and restore, and expected traffic before launch. Capacity for 1,000 concurrent visitors has not been established.
