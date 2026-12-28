# TubigRanks
https://www.tubigranks.com/

TubigRanks is a full-stack competitive ranking and matchmaking platform designed around competitive game systems.

The project focuses on building backend systems for player rankings, matchmaking, authentication, parties, and tournaments.

## Features

* **Elo-based Ranking System**

  * 8 competitive ranks
  * K-factor that varies by rank and match result
  * Placement matches for new players
  * Player rating updates based on match results

* **Competitive Matchmaking**

  * 1v1 and 2v2 queues
  * Skill-based matchmaking using player ratings, with a search range that widens over time
  * Two-player parties for 2v2

* **Tournament System**

  * Tournament creation and management
  * Automated bracket generation for single elimination, double elimination, and round robin
  * Match progression and results

* **Authentication**

  * Username and password login with bcrypt-hashed passwords
  * JWT-based sessions, checked by Express middleware on protected routes
  * Email verification and password reset, with the email shown and changeable in Settings

* **Friends and Online Status**

  * Friend requests and friends list
  * Online player tracking with Socket.IO

* **REST API**

  * Node.js and Express backend
  * Structured API endpoints for users, matches, the queue, parties, friends, and tournaments

* **Web Application**

  * React frontend
  * Lobby, queue, match, and tournament pages that refresh by polling the API
  * Player rankings and match information

## Tech Stack

### Frontend

* React
* JavaScript (JSX)
* React Router
* Vite
* CSS
* Socket.IO client

### Backend

* Node.js
* Express
* JavaScript (ES modules)
* REST API
* Socket.IO
* Resend (email)

### Database

* MongoDB
* Mongoose

### Authentication

* JSON Web Tokens (`jsonwebtoken`)
* bcrypt password hashing (`bcryptjs`)

### Deployment

* Render

## Architecture

```text
            React + Vite
             │        │
    REST API │        │ Socket.IO
      (HTTP) │        │ (online status)
             ▼        ▼
         Node.js + Express
                 │
                 │ Mongoose
                 ▼
              MongoDB
```

Socket.IO is only used to track which players are online. Everything else goes through the REST API, including matchmaking: the queue page polls over HTTP until a match is found.

The backend handles core competitive systems including matchmaking, ranking calculations, tournament management, authentication, and player data.

## Running the Tests

GitHub Actions runs the backend tests and the frontend build on every pull request and on every push to `main`. Pushing a branch and opening a pull request is enough to get a result.

To run them on your own machine, from the project folder:

```bash
npm --prefix backend install
npm --prefix backend test
```

The API tests need MongoDB 8 running on `127.0.0.1:27017` ([install guide](https://www.mongodb.com/docs/manual/administration/install-community/)). To use another server, set `TEST_MONGO_SERVER`, for example `mongodb://127.0.0.1:27018`. Recent macOS builds of MongoDB 8.0 need macOS 15 or newer.

Each run creates its own database and deletes it afterwards. The tests don't use `MONGO_URI`, and no real emails are sent.

The Elo and rank tests don't need MongoDB:

```bash
node --test backend/test/elo.test.js
```

To check that the frontend builds:

```bash
npm --prefix frontend install
npm --prefix frontend run build
```

Some match tests use exact point values, so update them when you change K-factors in `backend/utils/ranks.js` on purpose.

## Project Goals

TubigRanks was built to explore the backend engineering challenges involved in competitive multiplayer systems, including:

* Ranking and rating algorithms
* Matchmaking logic
* Queue management
* Tournament systems
* API design
* Database design
* Authentication and authorization
* Real-time competitive features

## Status

🚧 **In Development**

The project is actively being improved with additional backend features, matchmaking improvements, and system optimizations.

## Author

**Jared Gonzales**

Computer Science & Engineering — UC Merced
