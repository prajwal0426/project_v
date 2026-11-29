# VERTEX

VERTEX is a React/Vite application backed by a Node.js/Express API and MongoDB/Mongoose. The frontend is maintained separately; backend architecture and operational notes are in [`server/README.md`](server/README.md).

## Local Development

Install the root, client, and server dependencies using the repository's existing setup scripts. Configure backend-only values in `server/.env` using `server/.env.example` as the placeholder template.

```powershell
npm run dev --prefix server
```

Start the frontend separately from `client/` using its existing Vite script. The API health endpoint is `http://localhost:5000/api/health`.

## Database

MongoDB Atlas is the only database used by the application runtime. The backend uses one MongoDB client with Core, Control, and Vault database handles. An isolated legacy PostgreSQL importer remains available only for manually approved recovery of old source data; it is not imported by the API and no PostgreSQL server is required to run VERTEX.
