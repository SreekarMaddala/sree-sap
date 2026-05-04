# SAP Exam Practice (Static MCQ App)

This is a **no-backend** web-based MCQ exam practice app built with **HTML + CSS + JavaScript**.

## Features

- **120-question** question bank loaded from `questions.json`
- **Randomized** question order every start
- **Randomized** option order per question
- **One question at a time** with **Next/Previous**
- Change answers anytime before **Submit**
- **Timer** (optional)
- Results: **score**, correct vs your answer, and **review mode**
- **Restart exam**
- **Local score history** (stored in `localStorage`)
- **Dark/light theme toggle**

## Run it

### Option A (quick)

Open `index.html` in a browser.

### Option B (recommended)

Use a local static server (prevents some browsers from blocking `fetch()` of `questions.json`):

- VS Code / Cursor: install “Live Server”, then “Open with Live Server”

## Question data format

Questions live in `questions.json`:

- `statement`: question text
- `options`: array of `{ id: "A" | "B" | ... , text: string }`
- `correctOptionIds`: array of option ids (supports multi-correct)
- `explanation`: optional text (can be empty)

# sree-sap
