# Mafia with Friends

## Run on your computer
Install Node.js 18+, then in this folder: `npm install` and `npm start`.
Open http://localhost:3000. Friends on the same Wi-Fi use http://YOUR-COMPUTER-IP:3000.

To test alone, open tabs with different addresses: /?p=1, /?p=2, ... /?p=6.

## Play online
1. Push this folder to a GitHub repository.
2. On a Node host such as Render, create a Web Service from it.
3. Build command `npm install`, start command `npm start`. Share the URL it gives you.

Rooms live in memory, so restarting the server ends all games. Use a single server instance.
