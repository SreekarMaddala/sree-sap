const QUESTIONS_URL = "./questions.json";

const BANK_SIZE = 120;
const SEGMENT_SIZE = 30;

/** @typedef {'full'|'t1'|'t2'|'t3'|'t4'} ExamModeKey */

/** @type {Record<ExamModeKey, { label: string; slice: (raw: unknown[]) => unknown[] }>} */
const EXAM_MODES = {
  full: {
    label: "Full (120)",
    slice: (raw) => raw.slice(0, BANK_SIZE),
  },
  t1: {
    label: "Test 1 (Q1–30)",
    slice: (raw) => raw.slice(0, SEGMENT_SIZE),
  },
  t2: {
    label: "Test 2 (Q31–60)",
    slice: (raw) => raw.slice(30, 60),
  },
  t3: {
    label: "Test 3 (Q61–90)",
    slice: (raw) => raw.slice(60, 90),
  },
  t4: {
    label: "Test 4 (Q91–120)",
    slice: (raw) => raw.slice(90, BANK_SIZE),
  },
};

/**
 * @param {unknown[]} raw
 * @param {ExamModeKey} modeKey
 */
function pickQuestionsForMode(raw, modeKey) {
  const cfg = EXAM_MODES[modeKey];
  if (!cfg) throw new Error(`Unknown exam mode: ${modeKey}`);
  const picked = cfg.slice(raw);
  const expected = modeKey === "full" ? BANK_SIZE : SEGMENT_SIZE;
  if (picked.length !== expected) {
    throw new Error(
      `${cfg.label} needs exactly ${expected} questions from the bank (got ${picked.length}).`,
    );
  }
  return { questions: picked, examLabel: cfg.label };
}

function setExamTag(label) {
  const tag = $("examTag");
  tag.textContent = label ?? "";
  tag.classList.toggle("hidden", !label);
}

const STORAGE_KEYS = {
  theme: "sapExam.theme",
  history: "sapExam.history.v1",
};

/** @type {null | (() => void)} */
let resultTilt3dCleanup = null;

function $(id) {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing element: ${id}`);
  return el;
}

function shuffleInPlace(arr, rng = Math.random) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function pad2(n) {
  return String(n).padStart(2, "0");
}

function formatSeconds(totalSeconds) {
  const s = Math.max(0, Math.floor(totalSeconds));
  const mm = Math.floor(s / 60);
  const ss = s % 60;
  return `${pad2(mm)}:${pad2(ss)}`;
}

function loadTheme() {
  const saved = localStorage.getItem(STORAGE_KEYS.theme);
  const theme = saved === "light" ? "light" : "dark";
  document.documentElement.dataset.theme = theme;
}

function toggleTheme() {
  const current = document.documentElement.dataset.theme === "light" ? "light" : "dark";
  const next = current === "light" ? "dark" : "light";
  document.documentElement.dataset.theme = next;
  localStorage.setItem(STORAGE_KEYS.theme, next);
}

function loadHistory() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.history);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveHistory(entries) {
  localStorage.setItem(STORAGE_KEYS.history, JSON.stringify(entries.slice(0, 20)));
}

function renderHistory() {
  const history = loadHistory();
  const box = $("scoreHistory");
  if (!history.length) {
    box.textContent = "No attempts yet.";
    return;
  }

  box.innerHTML = "";
  const ul = document.createElement("ul");
  ul.style.margin = "0";
  ul.style.paddingLeft = "18px";
  ul.style.display = "grid";
  ul.style.gap = "6px";

  for (const h of history) {
    const li = document.createElement("li");
    const d = new Date(h.endedAt);
    const modeBit = h.examLabel ? `${h.examLabel} — ` : "";
    li.textContent = `${d.toLocaleString()} — ${modeBit}${h.score}/${h.total} (${h.percent}%) — ${h.timeTaken}`;
    ul.appendChild(li);
  }
  box.appendChild(ul);
}

function normalizeQuestion(raw) {
  const opts = raw.options.map((o) => ({
    id: o.id,
    text: String(o.text ?? "").trim(),
    isCorrect: raw.correctOptionIds.includes(o.id),
  }));
  return {
    id: raw.id,
    statement: String(raw.statement ?? "").trim(),
    explanation: raw.explanation ? String(raw.explanation).trim() : "",
    options: opts,
    multi: raw.correctOptionIds.length > 1,
  };
}

function prepareExam(questions, rng = Math.random) {
  const qList = questions.map(normalizeQuestion);
  shuffleInPlace(qList, rng);

  // Shuffle options per question but keep correctness using isCorrect.
  const prepared = qList.map((q) => {
    const options = q.options.map((o) => ({ ...o }));
    shuffleInPlace(options, rng);
    return {
      ...q,
      options,
    };
  });

  return prepared;
}

function setScreen(screenId) {
  const screens = ["startScreen", "examScreen", "resultScreen", "reviewScreen"];
  for (const id of screens) $(id).classList.toggle("hidden", id !== screenId);
}

function labelsForOptions(options) {
  // Display labels A/B/C/D regardless of underlying ids
  return options.map((_, idx) => String.fromCharCode("A".charCodeAt(0) + idx));
}

function getSelectedOptionIdsFromForm(q, form) {
  const inputs = Array.from(form.querySelectorAll("input[name='opt']"));
  const selected = inputs.filter((i) => i.checked).map((i) => i.value);
  return q.multi ? selected : selected.slice(0, 1);
}

function setSelectedOptionIdsToForm(selectedOptionIds, form) {
  const inputs = Array.from(form.querySelectorAll("input[name='opt']"));
  for (const i of inputs) i.checked = selectedOptionIds.includes(i.value);
}

function compareSets(a, b) {
  if (a.length !== b.length) return false;
  const sa = new Set(a);
  for (const x of b) if (!sa.has(x)) return false;
  return true;
}

function computeCorrectOptionIds(q) {
  return q.options.filter((o) => o.isCorrect).map((o) => o.id);
}

function clearFeedback() {
  const box = $("feedbackBox");
  box.classList.add("hidden");
  box.classList.remove("feedback--ok", "feedback--bad");
  box.textContent = "";

  const optionEls = Array.from($("optionsForm").querySelectorAll("label.option"));
  for (const el of optionEls) el.classList.remove("option--correct", "option--wrong");
}

function renderInstantFeedback(q) {
  const box = $("feedbackBox");
  const form = $("optionsForm");

  const isRevealed = !!state?.revealed?.has(q.id);
  if (!isRevealed) {
    clearFeedback();
    return;
  }

  const userIds = (state.answers.get(q.id) ?? []).slice().sort();
  const correctIds = computeCorrectOptionIds(q).slice().sort();
  const ok = compareSets(correctIds, userIds);

  // Highlight options: always show correct answers, and mark wrong selections.
  const correctSet = new Set(correctIds);
  const userSet = new Set(userIds);
  const optionEls = Array.from(form.querySelectorAll("label.option"));
  const inputs = Array.from(form.querySelectorAll("input[name='opt']"));

  optionEls.forEach((el, idx) => {
    el.classList.remove("option--correct", "option--wrong");
    const optId = inputs[idx]?.value;
    if (!optId) return;
    if (correctSet.has(optId)) el.classList.add("option--correct");
    if (userSet.has(optId) && !correctSet.has(optId)) el.classList.add("option--wrong");
  });

  box.classList.remove("hidden");
  box.classList.toggle("feedback--ok", userIds.length ? ok : false);
  box.classList.toggle("feedback--bad", userIds.length ? !ok : false);

  if (!userIds.length) {
    box.textContent = `Correct answer:\n${prettyAnswerLine(q, correctIds)}`;
  } else {
    const base = ok
      ? "Correct."
      : `Incorrect.\n\nCorrect answer:\n${prettyAnswerLine(q, correctIds)}`;
    box.textContent = `${base}\n\nClick Next to continue.`;
  }
}

function prettyAnswerLine(q, optionIds) {
  if (!optionIds?.length) return "(no answer)";
  const order = q.options.map((o) => o.id);
  const picked = optionIds.slice().sort((a, b) => order.indexOf(a) - order.indexOf(b));
  const labelMap = new Map();
  const labels = labelsForOptions(q.options);
  q.options.forEach((o, idx) => labelMap.set(o.id, `${labels[idx]}. ${o.text}`));
  return picked.map((id) => labelMap.get(id) ?? id).join("\n");
}

function nowIso() {
  return new Date().toISOString();
}

async function loadQuestions() {
  const res = await fetch(QUESTIONS_URL, { cache: "no-store" });
  if (!res.ok) throw new Error(`Failed to load questions.json (${res.status})`);
  const raw = await res.json();
  if (!Array.isArray(raw) || raw.length < BANK_SIZE) {
    throw new Error(`questions.json must contain at least ${BANK_SIZE} questions.`);
  }
  return raw;
}

/** @type {ReturnType<typeof createAppState>} */
let state = null;

function createAppState(preparedQuestions, timerEnabled, minutes, examLabel) {
  return {
    questions: preparedQuestions,
    examLabel,
    idx: 0,
    answers: new Map(), // questionId -> optionIds[]
    revealed: new Set(), // questionId -> boolean (reveal correct/wrong after navigation)
    startedAt: Date.now(),
    endedAt: null,
    timerEnabled,
    durationSeconds: Math.max(60, Math.floor(minutes * 60)),
    remainingSeconds: Math.max(60, Math.floor(minutes * 60)),
    timerHandle: null,
    submitted: false,
    score: null,
    perQuestion: null,
  };
}

function revealCurrentQuestion() {
  const q = state.questions[state.idx];
  if (!q) return;
  // Reveal only if user attempted at least one option.
  const selected = state.answers.get(q.id) ?? [];
  if (selected.length) state.revealed.add(q.id);
}

function shouldRevealBeforeNavigate() {
  const q = state.questions[state.idx];
  if (!q) return false;
  const selected = state.answers.get(q.id) ?? [];
  if (!selected.length) return false;
  return !state.revealed.has(q.id);
}

function renderQuestion() {
  const q = state.questions[state.idx];
  $("progressText").textContent = `Question ${state.idx + 1}/${state.questions.length}`;
  $("qMeta").textContent = q.multi ? "Select all that apply." : "Select one option.";
  $("qStem").textContent = q.statement;

  const form = $("optionsForm");
  form.innerHTML = "";
  clearFeedback();

  const type = q.multi ? "checkbox" : "radio";
  const displayLabels = labelsForOptions(q.options);

  q.options.forEach((opt, idx) => {
    const label = document.createElement("label");
    label.className = "option";

    const input = document.createElement("input");
    input.type = type;
    input.name = "opt";
    input.value = opt.id;
    input.addEventListener("change", () => {
      // If revealed, answers are locked until navigation.
      if (state.revealed.has(q.id)) {
        setSelectedOptionIdsToForm(state.answers.get(q.id) ?? [], form);
        return;
      }
      const selectedIds = getSelectedOptionIdsFromForm(q, form);
      state.answers.set(q.id, selectedIds);
      // For radios, clicking another option should store single selection.
      if (!q.multi) {
        // Ensure only one is checked (browser does it), but keep storage consistent.
        state.answers.set(q.id, selectedIds.slice(0, 1));
      }
    });

    const labelSpan = document.createElement("div");
    labelSpan.className = "option__label";
    labelSpan.textContent = `${displayLabels[idx]}`;

    const textSpan = document.createElement("div");
    textSpan.className = "option__text";
    textSpan.textContent = opt.text;

    label.appendChild(input);
    label.appendChild(labelSpan);
    label.appendChild(textSpan);
    form.appendChild(label);
  });

  const selected = state.answers.get(q.id) ?? [];
  setSelectedOptionIdsToForm(selected, form);
  renderInstantFeedback(q);

  // Lock inputs if revealed
  const locked = state.revealed.has(q.id);
  const inputs = Array.from(form.querySelectorAll("input[name='opt']"));
  for (const i of inputs) i.disabled = locked;

  $("prevBtn").disabled = state.idx === 0;
  $("nextBtn").disabled = state.idx === state.questions.length - 1;
}

function renderTimer() {
  const pill = $("timerPill");
  pill.classList.toggle("hidden", !state.timerEnabled);
  if (!state.timerEnabled) return;
  $("timerText").textContent = formatSeconds(state.remainingSeconds);
}

function startTimer() {
  if (!state.timerEnabled) return;
  stopTimer();
  renderTimer();
  state.timerHandle = window.setInterval(() => {
    state.remainingSeconds -= 1;
    renderTimer();
    if (state.remainingSeconds <= 0) {
      submitExam({ auto: true });
    }
  }, 1000);
}

function stopTimer() {
  if (state.timerHandle) {
    window.clearInterval(state.timerHandle);
    state.timerHandle = null;
  }
}

function computeResults() {
  let correct = 0;
  const perQuestion = state.questions.map((q, orderIdx) => {
    const correctIds = computeCorrectOptionIds(q).sort();
    const userIds = (state.answers.get(q.id) ?? []).slice().sort();
    const ok = compareSets(correctIds, userIds);
    if (ok) correct += 1;
    return {
      orderIdx,
      id: q.id,
      ok,
      correctIds,
      userIds,
    };
  });
  return { correct, total: state.questions.length, perQuestion };
}

function launchConfetti(host, count) {
  host.innerHTML = "";
  const colors = ["#ff4d67", "#4f8cff", "#22c55e", "#eab308", "#a855f7", "#06b6d4", "#f97316"];
  const frag = document.createDocumentFragment();
  for (let i = 0; i < count; i++) {
    const p = document.createElement("div");
    p.className = "confettiPiece";
    p.style.left = `${Math.random() * 100}%`;
    p.style.animationDuration = `${1.05 + Math.random() * 1.35}s`;
    p.style.animationDelay = `${Math.random() * 0.4}s`;
    p.style.background = colors[Math.floor(Math.random() * colors.length)];
    p.style.setProperty("--drift", `${(Math.random() - 0.5) * 240}px`);
    frag.appendChild(p);
  }
  host.appendChild(frag);
  window.setTimeout(() => {
    host.innerHTML = "";
  }, 4000);
}

function clearResultFanfare() {
  if (resultTilt3dCleanup) {
    resultTilt3dCleanup();
    resultTilt3dCleanup = null;
  }
  const reveal = $("scoreReveal");
  reveal.classList.remove(
    "scoreReveal--pop",
    "scoreReveal--wow",
    "scoreReveal--meh",
    "scoreReveal--entered",
  );
  const stage = reveal.closest(".scoreRevealStage");
  if (stage) {
    stage.classList.remove("scoreRevealStage--tilt");
    stage.style.removeProperty("--tilt-x");
    stage.style.removeProperty("--tilt-y");
  }
  $("resultConfetti").innerHTML = "";
  $("scorePercent").classList.remove("scoreReveal__percent--show");
}

/**
 * @param {{ correct: number; total: number; percent: number; auto: boolean }} p
 */
function playResultsFanfare({ correct, total, percent, auto }) {
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const reveal = $("scoreReveal");
  const inner = reveal.querySelector(".scoreReveal__inner");
  const numEl = $("scoreNum");
  const denomEl = $("scoreDenom");
  const pctEl = $("scorePercent");
  const autoEl = $("scoreAuto");
  const confettiHost = $("resultConfetti");

  if (resultTilt3dCleanup) {
    resultTilt3dCleanup();
    resultTilt3dCleanup = null;
  }
  const stageReset = reveal.closest(".scoreRevealStage");
  if (stageReset) {
    stageReset.classList.remove("scoreRevealStage--tilt");
    stageReset.style.removeProperty("--tilt-x");
    stageReset.style.removeProperty("--tilt-y");
  }
  reveal.classList.remove(
    "scoreReveal--pop",
    "scoreReveal--wow",
    "scoreReveal--meh",
    "scoreReveal--entered",
  );
  pctEl.classList.remove("scoreReveal__percent--show");
  confettiHost.innerHTML = "";

  const wow = percent >= 70;
  reveal.classList.add(wow ? "scoreReveal--wow" : "scoreReveal--meh");
  denomEl.textContent = String(total);
  autoEl.classList.toggle("hidden", !auto);
  autoEl.textContent = auto ? "Auto-submitted when time ran out." : "";

  if (!inner) {
    numEl.textContent = String(correct);
    pctEl.textContent = `${percent}%`;
    pctEl.classList.add("scoreReveal__percent--show");
    return;
  }

  if (reduceMotion) {
    numEl.textContent = String(correct);
    pctEl.textContent = `${percent}%`;
    pctEl.classList.add("scoreReveal__percent--show");
    reveal.classList.add("scoreReveal--pop", "scoreReveal--entered");
    return;
  }

  numEl.textContent = "0";
  pctEl.textContent = "";

  requestAnimationFrame(() => {
    void reveal.offsetWidth;
    reveal.classList.add("scoreReveal--pop");
    launchConfetti(confettiHost, wow ? 86 : 54);

    function onAnimEnd(e) {
      if (e.target !== inner || e.animationName !== "scoreInnerEnter3d") return;
      inner.removeEventListener("animationend", onAnimEnd);
      reveal.classList.add("scoreReveal--entered");
      const stage = reveal.closest(".scoreRevealStage");
      if (!stage) return;
      stage.classList.add("scoreRevealStage--tilt");

      function onMove(ev) {
        const r = stage.getBoundingClientRect();
        const px = (ev.clientX - r.left) / r.width - 0.5;
        const py = (ev.clientY - r.top) / r.height - 0.5;
        stage.style.setProperty("--tilt-y", `${(px * 14).toFixed(2)}deg`);
        stage.style.setProperty("--tilt-x", `${(-py * 9).toFixed(2)}deg`);
      }
      function onLeave() {
        stage.style.setProperty("--tilt-x", "0deg");
        stage.style.setProperty("--tilt-y", "0deg");
      }
      stage.addEventListener("mousemove", onMove);
      stage.addEventListener("mouseleave", onLeave);

      resultTilt3dCleanup = () => {
        stage.removeEventListener("mousemove", onMove);
        stage.removeEventListener("mouseleave", onLeave);
      };
    }
    inner.addEventListener("animationend", onAnimEnd);

    const dur = Math.min(1200, 380 + correct * 16);
    const start = performance.now();
    function tick(now) {
      const t = Math.min(1, (now - start) / dur);
      const eased = 1 - (1 - t) ** 3;
      numEl.textContent = String(Math.round(correct * eased));
      if (t < 1) {
        requestAnimationFrame(tick);
      } else {
        numEl.textContent = String(correct);
        pctEl.textContent = `${percent}%`;
        void pctEl.offsetWidth;
        pctEl.classList.add("scoreReveal__percent--show");
      }
    }
    requestAnimationFrame(tick);
  });
}

function submitExam({ auto } = { auto: false }) {
  if (state.submitted) return;
  state.submitted = true;
  state.endedAt = Date.now();
  stopTimer();

  const results = computeResults();
  state.score = results.correct;
  state.perQuestion = results.perQuestion;

  const total = results.total;
  const percent = Math.round((results.correct / total) * 100);
  const timeTakenSeconds = Math.max(0, Math.floor((state.endedAt - state.startedAt) / 1000));

  $("timeTakenText").textContent = `Time taken: ${formatSeconds(timeTakenSeconds)}`;

  const attempted = state.questions.reduce((acc, q) => acc + ((state.answers.get(q.id) ?? []).length ? 1 : 0), 0);
  const unattempted = total - attempted;
  $("summaryStats").textContent = `Attempted: ${attempted} • Unattempted: ${unattempted} • Correct: ${results.correct} • Wrong: ${total - results.correct}`;

  // Save history
  const history = loadHistory();
  history.unshift({
    endedAt: nowIso(),
    examLabel: state.examLabel,
    score: results.correct,
    total,
    percent,
    timeTaken: formatSeconds(timeTakenSeconds),
  });
  saveHistory(history);
  renderHistory();

  setScreen("resultScreen");
  playResultsFanfare({ correct: results.correct, total, percent, auto });
}

function renderReview() {
  const list = $("reviewList");
  list.innerHTML = "";

  const perById = new Map(state.perQuestion.map((r) => [r.id, r]));

  state.questions.forEach((q, idx) => {
    const r = perById.get(q.id);
    const wrap = document.createElement("div");
    wrap.className = "reviewItem";

    const top = document.createElement("div");
    top.className = "reviewItem__top";

    const left = document.createElement("div");
    left.innerHTML = `<strong>Q${idx + 1}</strong> <span class="muted">(${q.multi ? "multi" : "single"})</span>`;

    const badge = document.createElement("div");
    badge.className = `badge ${r.ok ? "badge--ok" : "badge--bad"}`;
    badge.textContent = r.ok ? "Correct" : "Wrong";

    top.appendChild(left);
    top.appendChild(badge);

    const stem = document.createElement("div");
    stem.className = "reviewItem__stem";
    stem.textContent = q.statement;

    const answers = document.createElement("div");
    answers.className = "reviewItem__answers";

    const userLine = document.createElement("div");
    userLine.className = "answerLine";
    userLine.innerHTML = `<strong>Your answer:</strong>\n${prettyAnswerLine(q, r.userIds)}`;

    const correctLine = document.createElement("div");
    correctLine.className = "answerLine";
    correctLine.innerHTML = `<strong>Correct answer:</strong>\n${prettyAnswerLine(q, r.correctIds)}`;

    answers.appendChild(userLine);
    answers.appendChild(correctLine);

    if (q.explanation) {
      const exp = document.createElement("div");
      exp.className = "answerLine";
      exp.innerHTML = `<strong>Explanation:</strong>\n${q.explanation}`;
      answers.appendChild(exp);
    }

    wrap.appendChild(top);
    wrap.appendChild(stem);
    wrap.appendChild(answers);

    list.appendChild(wrap);
  });
}

function restartToStart() {
  stopTimer();
  state = null;
  setExamTag("");
  clearResultFanfare();
  setScreen("startScreen");
}

function wireUi() {
  $("themeToggle").addEventListener("click", toggleTheme);
  $("restartBtn").addEventListener("click", () => {
    if (!state || !state.questions?.length) {
      restartToStart();
      return;
    }
    const ok = confirm("Restart will clear current answers. Continue?");
    if (ok) restartToStart();
  });

  $("startBtn").addEventListener("click", async () => {
    const timerEnabled = $("timerEnabled").checked;
    const minutes = Number($("minutesInput").value || 60);
    /** @type {ExamModeKey} */
    const modeKey = $("examMode").value;

    const raw = await loadQuestions();
    const { questions: bankSlice, examLabel } = pickQuestionsForMode(raw, modeKey);
    const prepared = prepareExam(bankSlice);
    state = createAppState(prepared, timerEnabled, minutes, examLabel);

    setExamTag(examLabel);
    setScreen("examScreen");
    renderQuestion();
    renderTimer();
    startTimer();
  });

  $("prevBtn").addEventListener("click", () => {
    if (state.idx > 0) {
      if (shouldRevealBeforeNavigate()) {
        revealCurrentQuestion();
        renderInstantFeedback(state.questions[state.idx]);
        return;
      }
      state.idx -= 1;
      renderQuestion();
    }
  });

  $("nextBtn").addEventListener("click", () => {
    if (state.idx < state.questions.length - 1) {
      if (shouldRevealBeforeNavigate()) {
        revealCurrentQuestion();
        renderInstantFeedback(state.questions[state.idx]);
        return;
      }
      state.idx += 1;
      renderQuestion();
    }
  });

  $("submitBtn").addEventListener("click", () => {
    const ok = confirm("Submit exam now? You won't be able to change answers after submission.");
    if (ok) submitExam({ auto: false });
  });

  $("reviewBtn").addEventListener("click", () => {
    renderReview();
    setScreen("reviewScreen");
  });

  $("exitReviewBtn").addEventListener("click", () => {
    setScreen("resultScreen");
  });

  $("backToStartBtn").addEventListener("click", () => {
    restartToStart();
  });
}

// Boot
loadTheme();
renderHistory();
wireUi();

