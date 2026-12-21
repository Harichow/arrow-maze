# Arrow Maze

Arrow Maze is a browser based arrow puzzle with a dark dotted board, SVG paths, and private two player waiting rooms. The room service currently keeps rooms in memory, so MongoDB is not needed for local play. The guest start request, synchronized matches, and authoritative multiplayer gameplay are later phases.

## What each tool does

- **VS Code** is the editor for project files. Its integrated terminal runs the commands in this guide.
- **Node.js** runs JavaScript outside the browser, including the room server.
- **npm** installs packages and runs the commands defined in `package.json`.
- **React** builds the interactive screens. **Vite** serves the frontend while you work and builds it for production.
- **Express** serves the backend health endpoint. **Socket.IO** maintains live connections between the browser and server.
- **Git** tracks changes so you can review or restore versions. GitHub can host a repository later; it is not needed to run locally.
- **MongoDB Atlas** can store profiles and match history in a later version. It is not part of this prototype setup.

## Prerequisites

This project uses Node.js and npm. The development computer has Node `v22.23.5`, npm `10.9.9`, VS Code, and Git available. If you set up another computer, install the current Node.js LTS release from [nodejs.org](https://nodejs.org/); npm is included. Close and reopen VS Code afterward. No database or extra global tool is required.

## Open the project folder

1. Open VS Code.
2. Choose **File → Open Folder…** and open the `arrow-maze` folder.
3. Choose **Terminal → New Terminal**. The prompt should be in the project root, the folder containing this README and `package.json`.

To check the folder, run `pwd`. On this computer, the expected output is `/Users/harichowdary/arrow-maze`. If it differs, use **File → Open Folder…** to open the project root before continuing.

## Install packages

In the VS Code terminal opened at the project root, run:

```sh
npm install
```

This installs the client, server, and development dependencies from the workspace package files. A successful run ends with an `added ... packages` or `up to date` message and no `npm ERR!`. If npm reports a network or registry error, check the internet connection and retry. If it cannot find `package.json`, check that the terminal is in the project root with `pwd`.

## Run the application

Open a VS Code terminal at the project root and run:

```sh
npm run dev
```

This starts the Express/Socket.IO server and the Vite frontend together. Keep the terminal open. Vite prints a local URL, usually `http://localhost:5173/`; open it in a browser. The server listens on port `3001` and exposes a health check at `http://localhost:3001/health`.

The server does not auto-restart when its source changes. After editing server files, stop the app with **Control+C** and run `npm run dev` again.

If the browser URL is `http://localhost:5174/` because port 5173 was already taken, the room server allows that local origin too. If another port is selected, set `CLIENT_ORIGIN` to that exact origin before starting the server or use port 5173. If the terminal reports that a port is already in use, stop the other development server with **Control+C**, then run the command again. To stop both services, click their terminal and press **Control+C**.

You can also run just one service from the project root:

```sh
npm run dev:client
```

Starts the Vite frontend only. Use this when a backend is already running on port 3001.

```sh
npm run dev:server
```

Starts the Node.js room server only. Use this when the frontend is already running.

## Try a private room

1. Open the app in one browser window and choose **Create Room**. Enter a temporary username and choose **Create private room**.
2. Copy the seven character room code shown in the waiting room.
3. Open the app in a second browser session (for example, a private window), choose **Join Room**, enter a different username and the code, and choose **Join room**.
4. Both waiting rooms should show the host and guest. The guest chooses **Request Start**; the host sees the guest is ready and chooses **Start Match**.
5. After the shared countdown, both boards show the same maze. Selecting an arrow is checked by the server; blocked arrows cost a heart, and the opponent's progress, lives, and timer update without showing their board.
6. The guest leaving before the host starts cancels the pending request. The host leaving or the room timing out closes the room.

Solo Play uses the **Hard** puzzle profile (75 long arrows covering every point on a 43 by 43 grid). Many routes bend between rows. Hard mode hides the dot layer for the packed arrow look. Medium and hard boards show **−**, **+**, and **Reset** zoom controls; the board viewport can scroll when zoomed in.

For private matches, the host chooses **Easy** (18 arrows, 21 by 21 grid), **Medium** (32 arrows, 31 by 31 grid), or **Hard** (75 long arrows covering every point on a 43 by 43 grid) in the room lobby. The server generates and validates a seeded puzzle at the selected difficulty. The first player to clear every arrow wins; the other player receives a time out result. Losing all three hearts also ends the match. The result screen shows both players' final stats and provides **Play Again** and **Return Home** actions.

The server limits each room to two connected players and validates room codes and duplicate usernames. The guest can request a start; only the host can authorize it. After authorization, the server creates one validated seeded maze and sends both players the same maze and countdown. The server also validates each player's moves and sends opponent statistics without sending the opponent's maze state.

## Run the checks

From the project root:

```sh
npm test
```

This runs the Node test suite for the game engine and room manager. A successful run ends with all tests passing.

```sh
npm run build --workspace client
```

This creates the optimized frontend build under `client/dist/`. Successful output includes a Vite `built in ...` line. If a check fails, read the first error and confirm dependencies were installed from the project root with `npm install`.

## Deployment preparation

The deployment files are ready, but a live deployment needs a GitHub repository and access to Vercel and Render. The current preview includes solo play, three room difficulty choices, host-authorized match launch, server-validated moves, live opponent statistics, winner detection, timeout results, and rematch flow. Production deployment still needs to be configured with your GitHub, Vercel, and Render accounts.

### Publish the source repository

The project folder needs a Git repository before Vercel or Render can build it from GitHub. In the VS Code terminal at the project root, run:

```sh
git init
git add .
git commit -m "Prepare Arrow Maze deployment"
```

`git init` starts local version tracking, `git add .` stages the project files, and `git commit` saves the first version. These commands do not upload the files. On GitHub, create an empty repository (a **private** repository is a good default), then follow GitHub's instructions to add that repository as the `origin` remote and push the commit. Do not include account passwords or access tokens in project files.

### Deploy the frontend on Vercel

1. Import the same GitHub repository into Vercel. The root [vercel.json](vercel.json) builds the `client` workspace and serves `client/dist` with a fallback for app routes.
2. Deploy the frontend once to get its production URL. The room buttons will not connect yet; the backend URL is added after Render creates the service.

### Deploy the backend on Render

1. In Render, create a new Blueprint from the GitHub repository. Render reads [render.yaml](render.yaml), installs dependencies, starts the Node server, and checks `/health`.
2. Set the Render service's `CLIENT_ORIGIN` environment variable to the exact Vercel origin from the previous step, such as `https://your-project.vercel.app` (without a path or trailing slash). Save the change and redeploy the service.
3. Copy the backend's Render URL, such as `https://arrow-maze-server.onrender.com`.

### Connect and verify them

1. In Vercel project settings, add the environment variable `VITE_SERVER_URL` with the Render backend URL. Set it for Preview and Production as needed, then redeploy so Vite includes it in the frontend build.
2. If the Vercel origin changes, update Render's `CLIENT_ORIGIN` and redeploy the backend.
3. Open the Vercel URL and test room creation and joining in two browser sessions. Confirm the Render `/health` URL returns JSON with `"status":"ok"`.

Render's free web services can spin down after inactivity, so the first connection after a quiet period may take longer. See [Render web service behavior](https://render.com/docs/your-first-deploy).

Vercel and Render each need the project's GitHub source to build. Keep the GitHub repository private unless you intentionally want the source code public. The generated deployment URLs are public unless you enable provider access controls.

## Project layout

```text
arrow-maze/
├── client/                  # React/Vite browser app and shared puzzle engine
│   └── src/
│       ├── game/             # SVG board, paths, generator, and game rules
│       └── multiplayer/      # Socket.IO room session hook
├── server/                  # Express and Socket.IO backend
│   └── src/rooms/            # Room lifecycle and room manager tests
├── package.json              # npm workspaces and project commands
├── package-lock.json         # Resolved dependency versions
├── .gitignore                # Local dependencies, builds, and secrets
└── README.md                 # Setup and development guide
```

## Current development phases

1. **Visual game:** responsive dark screen, dotted SVG board, arrow paths, controls, hearts, and progress display.
2. **Puzzle engine:** geometric move validation, seeded solvable maze generation, move animation, hearts, and engine tests.
3. **Private rooms:** Express/Socket.IO server, room creation and joining, two player limit, lobby updates, and disconnect/expiry handling.
4. **Start request:** guest requests a start; the host authorizes it; server generates and shares one validated maze and synchronized countdown. Complete.
5. **Multiplayer gameplay:** server validates moves and sends live opponent statistics without revealing the opponent's maze. Complete.
6. **Results and reliability:** authoritative winner detection, rematch, reconnection behavior, mobile checks, and production deployment.

Vercel and Render are possible hosting targets after local multiplayer behavior is complete. MongoDB Atlas remains optional until persistence is added.
