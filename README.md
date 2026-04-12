# Pitch the Product

Modern competition management system for a realtime Pitch the Product event.

## Tech Stack
- Frontend: React + Vite + Tailwind CSS
- Backend: Node.js + Express
- Database: MongoDB + Mongoose
- Real-time: Socket.io
- Auth: Username-only proof of concept

## Run Locally
1. Install MongoDB and start a local server, or set `MONGO_URI` in `backend/.env`.
2. From the workspace root:
   - `cd backend && npm install`
   - `cd ../frontend && npm install`
3. Seed the database:
   - `cd backend && npm run seed`
4. Start backend and frontend separately:
   - `cd backend && npm run dev`
   - `cd ../frontend && npm run dev`
5. Open the frontend at `http://localhost:5173`.

## Notes
- Default admin user: `admin`
- Judge usernames and participant usernames are created dynamically.
- Use the Admin dashboard to create judging panels, add companies, configure timers, and start the game.
