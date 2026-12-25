# TaskFlow: Project Management Tool

A collaborative task management web app, similar to Trello or Asana.
Built for CodeAlpha Internship Task 3.

## Features
- User registration and login
- Group projects with team members
- Task boards: To do, In progress, Done
- Drag and drop task cards
- Task assignment and priority levels
- Comments inside tasks
- Live updates and notifications using WebSockets

## Tech Stack
- **Frontend:** HTML, CSS, JavaScript
- **Backend:** Node.js, Express.js
- **Real-time:** Socket.io
- **Database:** JSON file (`data.json`)

## Project Structure
```
taskflow/
├── public/
│   ├── index.html
│   ├── style.css
│   └── app.js
├── server.js
├── package.json
└── README.md
```

## How to Run
1. Install Node.js 18 or newer.
2. Clone the repository:
   ```
   git clone https://github.com/swarnarishi2007-ux/taskflow.git
   cd taskflow
   ```
3. Install dependencies: `npm install`
4. Start the server: `npm start`
5. Open http://localhost:3000

##then what can run in powershell
git add README.md
git commit -m "Update README"
git push -u origin main
