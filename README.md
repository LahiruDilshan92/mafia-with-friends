# Mafia with Friends

## Play online
[Play Mafia with Friends](https://mafia-with-friends.onrender.com/)
Create a room, then share its invite link or room code. At least 6 players must be connected to start; rooms support up to 16 players.

## Run on your computer
Install Node.js 22 or later, then in this folder run `npm install` and `npm start`.
Open http://localhost:3000. Friends on the same Wi-Fi use http://YOUR-COMPUTER-IP:3000.

To test alone, open tabs with different addresses: /?p=1, /?p=2, ... /?p=6.

## Hosting notes
- Keep the service to one instance. Rooms are stored in memory and are not shared between instances.
- Restarting, redeploying, or spinning down the server ends active games.
- Render's free web services spin down after 15 minutes without inbound traffic and can take about a minute to wake. Use an always-on paid instance if you need the game to remain available continuously.
