const loadingScreen = document.getElementById("loading-screen");
const sidebar = document.getElementById("sidebar");
const sidebarBackdrop = document.getElementById("sidebar-backdrop");
const newChatBtn = document.getElementById("new-chat-btn");
const threadSearch = document.getElementById("thread-search");
const threadList = document.getElementById("thread-list");
const toggleSidebarBtn = document.getElementById("toggle-sidebar-btn");
const statusDot = document.getElementById("status-dot");
const clearChatBtn = document.getElementById("clear-chat-btn");
const chatStream = document.getElementById("chat-stream");
const memoryInput = document.getElementById("memory-input");
const addMemoryBtn = document.getElementById("add-memory-btn");
const memoryList = document.getElementById("memory-list");
const composer = document.getElementById("composer");
const docInput = document.getElementById("doc-input");
const uploadDocBtn = document.getElementById("upload-doc-btn");
const userInput = document.getElementById("user-input");
const sendBtn = document.getElementById("send-btn");

const DEFAULT_GREETING = "Hello. What's on your mind today?";

let state = {
  threads: [],
  activeThreadId: null,
  memories: [],
  searchQuery: "",
  isSending: false,
};

let pendingAttachment = null;

let loaderRafId = null;
let loaderDismissed = false;
let cleanupLoaderListeners = null;

let activeSpeakBtn = null;
let activeAudio = null;
let ttsAbortController = null;
let speechSessionId = 0;

function isMobileViewport() {
  return window.innerWidth <= 768;
}

function syncMobileBackdrop() {
  if (!sidebarBackdrop || !sidebar) return;
  const isOpen = isMobileViewport() && !sidebar.classList.contains("collapsed");
  sidebarBackdrop.classList.toggle("visible", isOpen);
  sidebarBackdrop.setAttribute("aria-hidden", String(!isOpen));
}

function closeMobileDrawer() {
  if (isMobileViewport() && sidebar) {
    sidebar.classList.add("collapsed");
    syncMobileBackdrop();
  }
}

function uid(prefix = "id") {
  if (window.crypto && typeof window.crypto.randomUUID === "function") {
    return `${prefix}_${window.crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function showLoaderFallbackNotice(message) {
  const wrapEl = document.getElementById("wrap");
  if (!wrapEl) return;
  wrapEl.innerHTML = `<div style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;color:#fffaf4;font-size:0.95rem;padding:24px;text-align:center;">${message}</div>`;
}

function initThreeLoader() {
  const wrapEl = document.getElementById("wrap");
  if (!wrapEl || !loadingScreen) return;

  if (typeof THREE === "undefined") {
    showLoaderFallbackNotice("Three.js didn't load. Click or tap anywhere to enter OS1.");
    return;
  }

  try {
    const canvassize = 500;
    const tubeLength = 30;
    const radius = 5.6;
    const rotatevalue = 0.035;
    const pi2 = Math.PI * 2;

    let acceleration = 0;
    let animatestep = 0;
    let toend = false;

    const group = new THREE.Group();
    const camera = new THREE.PerspectiveCamera(65, 1, 1, 10000);
    camera.position.z = 150;

    const scene = new THREE.Scene();
    scene.add(group);

    class RibbonCurve extends THREE.Curve {
      getPoint(percent, optionalTarget = new THREE.Vector3()) {
        const x = tubeLength * Math.sin(pi2 * percent);
        const y = radius * Math.cos(pi2 * 3 * percent);
        let t = (percent % 0.25) / 0.25;
        t = (percent % 0.25) - (2 * (1 - t) * t * -0.0185 + t * t * 0.25);
        if (Math.floor(percent / 0.25) === 0 || Math.floor(percent / 0.25) === 2) {
          t *= -1;
        }
        const z = radius * Math.sin(pi2 * 2 * (percent - t));
        return optionalTarget.set(x, y, z);
      }
    }

    const mesh = new THREE.Mesh(
      new THREE.TubeGeometry(new RibbonCurve(), 200, 1.1, 2, true),
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 1,
        depthWrite: false,
      })
    );
    group.add(mesh);

    const ringcover = new THREE.Mesh(
      new THREE.PlaneGeometry(50, 15, 1),
      new THREE.MeshBasicMaterial({
        color: 0xd1684e,
        opacity: 0,
        transparent: true,
        depthWrite: false,
      })
    );
    ringcover.position.x = tubeLength + 1;
    ringcover.rotation.y = Math.PI / 2;
    group.add(ringcover);

    const ring = new THREE.Mesh(
      new THREE.RingGeometry(4.3, 5.55, 32),
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        opacity: 0,
        transparent: true,
        depthWrite: false,
      })
    );
    ring.position.x = tubeLength + 1.1;
    ring.rotation.y = Math.PI / 2;
    group.add(ring);

    for (let i = 0; i < 10; i++) {
      const plain = new THREE.Mesh(
        new THREE.PlaneGeometry(tubeLength * 2 + 1, radius * 3, 1),
        new THREE.MeshBasicMaterial({
          color: 0xd1684e,
          transparent: true,
          opacity: 0.13,
          depthWrite: false,
        })
      );
      plain.position.z = -12 + i * 0.5;
      group.add(plain);
    }

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(canvassize, canvassize, false);
    renderer.setClearColor("#d1684e");

    wrapEl.innerHTML = "";
    wrapEl.appendChild(renderer.domElement);

    const onPressStart = () => {
      if (loaderDismissed) return;
      toend = true;
    };
    const onPressEnd = () => {
      toend = false;
    };

    loadingScreen.addEventListener("mousedown", onPressStart);
    loadingScreen.addEventListener("touchstart", onPressStart, { passive: true });
    window.addEventListener("mouseup", onPressEnd);
    window.addEventListener("touchend", onPressEnd);

    cleanupLoaderListeners = () => {
      loadingScreen.removeEventListener("mousedown", onPressStart);
      loadingScreen.removeEventListener("touchstart", onPressStart);
      window.removeEventListener("mouseup", onPressEnd);
      window.removeEventListener("touchend", onPressEnd);
    };

    function easing(t, b, c, d) {
      if ((t /= d / 2) < 1) return (c / 2) * t * t + b;
      return (c / 2) * ((t -= 2) * t * t + 2) + b;
    }

    function renderFrame() {
      animatestep = Math.max(0, Math.min(240, toend ? animatestep + 1 : animatestep - 4));
      acceleration = easing(animatestep, 0, 1, 240);

      if (acceleration > 0.35) {
        let progress = (acceleration - 0.35) / 0.65;
        group.rotation.y = (-Math.PI / 2) * progress;
        group.position.z = 50 * progress;
        progress = Math.max(0, (acceleration - 0.97) / 0.03);
        mesh.material.opacity = 1 - progress;
        ringcover.material.opacity = ring.material.opacity = progress;
        ring.scale.x = ring.scale.y = 0.9 + 0.1 * progress;
      }

      renderer.render(scene, camera);
    }

    function tick() {
      if (loaderDismissed) return;
      mesh.rotation.x += rotatevalue + acceleration;
      renderFrame();
      loaderRafId = requestAnimationFrame(tick);
    }

    tick();
  } catch (err) {
    console.warn("Three.js loader fallback:", err);
    showLoaderFallbackNotice("WebGL unavailable. Click or tap anywhere to enter OS1.");
  }
}

function stopThreeLoader() {
  loaderDismissed = true;
  if (loaderRafId !== null) {
    cancelAnimationFrame(loaderRafId);
    loaderRafId = null;
  }
  if (typeof cleanupLoaderListeners === "function") {
    cleanupLoaderListeners();
    cleanupLoaderListeners = null;
  }
}

function hideLoadingScreen() {
  stopThreeLoader();
  if (!loadingScreen) return;
  loadingScreen.classList.add("hidden");
  loadingScreen.setAttribute("aria-hidden", "true");
}

function setThinking(thinking) {
  state.isSending = thinking;
  if (statusDot) {
    statusDot.classList.toggle("thinking", thinking);
    statusDot.title = thinking ? "Thinking..." : "Ready";
  }
  if (sendBtn) sendBtn.disabled = thinking;
  if (uploadDocBtn) uploadDocBtn.disabled = thinking;
  if (userInput) userInput.disabled = thinking;
}

function resetSpeakState() {
  if (activeSpeakBtn) {
    activeSpeakBtn.dataset.speaking = "false";
    activeSpeakBtn = null;
  }
}

function stopSpeech() {
  speechSessionId += 1;

  if (ttsAbortController) {
    ttsAbortController.abort();
    ttsAbortController = null;
  }

  if (activeAudio) {
    activeAudio.pause();
    activeAudio.currentTime = 0;
    if (activeAudio.dataset.objectUrl) {
      URL.revokeObjectURL(activeAudio.dataset.objectUrl);
    }
    activeAudio = null;
  }

  if ("speechSynthesis" in window) {
    window.speechSynthesis.cancel();
  }

  resetSpeakState();
}

function pickFemaleVoice(text = "") {
  if (!("speechSynthesis" in window)) return null;
  const voices = window.speechSynthesis.getVoices() || [];
  if (!voices.length) return null;

  const looksSpanish =
    /[áéíóúñ¿¡]/i.test(text) ||
    /\b(hola|gracias|por favor|qué|como|cómo|estás|puedo|tengo|entonces|bueno)\b/i.test(text);
  const langPrefix = looksSpanish ? "es" : "en";

  const avoidRegex = /zarvox|trinoids|whisper|bells|boing|bad news|good news|organ|cellos|pipe organ/i;
  const naturalScore = (v) => {
    let score = 0;
    if (v.lang && v.lang.toLowerCase().startsWith(langPrefix)) score += 20;
    if (/natural|neural|online|enhanced|premium|google|microsoft/i.test(v.name)) score += 15;
    if (/female|woman|samantha|ava|allison|aria|jenny|fiona|moira|karen|victoria|zira|paulina|helena|sabina|sofia|camila|luisa|paloma|elena|ximena/i.test(v.name)) {
      score += 12;
    }
    if (v.localService === false) score += 4;
    if (avoidRegex.test(v.name)) score -= 50;
    return score;
  };

  return [...voices].sort((a, b) => naturalScore(b) - naturalScore(a))[0] || null;
}

function splitIntoSpeechChunks(text) {
  const cleaned = text
    .replace(/```[\s\S]*?```/g, " Code block omitted. ")
    .replace(/[#*_`~>-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned) return [];
  const parts = cleaned.match(/[^.!?]+[.!?]+(?:\s|$)|[^.!?]+$/g) || [cleaned];
  return parts.map((s) => s.trim()).filter(Boolean);
}

if ("speechSynthesis" in window) {
  window.speechSynthesis.getVoices();
  window.speechSynthesis.onvoiceschanged = () => {
    window.speechSynthesis.getVoices();
  };
}

async function speakFemaleVoice(text, buttonEl) {
  const wasSameButtonSpeaking =
    buttonEl && buttonEl.dataset.speaking === "true" && activeSpeakBtn === buttonEl;

  stopSpeech();

  if (wasSameButtonSpeaking || !text) return;

  const sessionId = speechSessionId;
  const controller = new AbortController();
  ttsAbortController = controller;

  if (buttonEl) {
    activeSpeakBtn = buttonEl;
    buttonEl.dataset.speaking = "true";
  }

  try {
    const res = await fetch("/api/tts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
      signal: controller.signal,
    });

    if (!res.ok) throw new Error(`TTS request failed (${res.status})`);

    const blob = await res.blob();
    if (sessionId !== speechSessionId) return;

    const objectUrl = URL.createObjectURL(blob);
    const audio = new Audio(objectUrl);
    audio.dataset.objectUrl = objectUrl;
    activeAudio = audio;
    ttsAbortController = null;

    audio.onended = () => {
      if (activeAudio === audio) {
        URL.revokeObjectURL(objectUrl);
        activeAudio = null;
      }
      if (sessionId === speechSessionId) resetSpeakState();
    };

    audio.onerror = () => {
      if (activeAudio === audio) {
        URL.revokeObjectURL(objectUrl);
        activeAudio = null;
      }
      if (sessionId === speechSessionId) resetSpeakState();
    };

    await audio.play();
  } catch (err) {
    if (err?.name === "AbortError") return;
    ttsAbortController = null;
    if (sessionId !== speechSessionId) return;

    if (!("speechSynthesis" in window)) {
      resetSpeakState();
      return;
    }

    const chunks = splitIntoSpeechChunks(text);
    if (!chunks.length) {
      resetSpeakState();
      return;
    }

    const voice = pickFemaleVoice(text);
    let index = 0;

    const speakNext = () => {
      if (sessionId !== speechSessionId) return;
      if (index >= chunks.length) {
        resetSpeakState();
        return;
      }

      const utterance = new SpeechSynthesisUtterance(chunks[index]);
      index += 1;
      if (voice) {
        utterance.voice = voice;
        utterance.lang = voice.lang;
      }
      utterance.pitch = 1.0;
      utterance.rate = 1.05;
      utterance.onend = () => {
        if (sessionId === speechSessionId) speakNext();
      };
      utterance.onerror = () => resetSpeakState();
      window.speechSynthesis.speak(utterance);
    };

    speakNext();
  }
}

function getActiveThread() {
  return state.threads.find((t) => t.id === state.activeThreadId) || null;
}

function deriveTitleFromText(text) {
  const cleaned = text.replace(/\s+/g, " ").trim();
  if (!cleaned) return "New Chat";
  return cleaned.length > 36 ? `${cleaned.slice(0, 36).trim()}...` : cleaned;
}

function appendInlineNodes(parent, text) {
  const pattern = /(`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*)/g;
  let lastIdx = 0;
  let match;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIdx) {
      parent.appendChild(document.createTextNode(text.slice(lastIdx, match.index)));
    }
    const token = match[0];
    if (token.startsWith("`") && token.endsWith("`")) {
      const code = document.createElement("code");
      code.className = "msg-inline-code";
      code.textContent = token.slice(1, -1);
      parent.appendChild(code);
    } else if (token.startsWith("**") && token.endsWith("**")) {
      const strong = document.createElement("strong");
      strong.textContent = token.slice(2, -2);
      parent.appendChild(strong);
    } else if (token.startsWith("*") && token.endsWith("*")) {
      const em = document.createElement("em");
      em.textContent = token.slice(1, -1);
      parent.appendChild(em);
    }
    lastIdx = pattern.lastIndex;
  }

  if (lastIdx < text.length) {
    parent.appendChild(document.createTextNode(text.slice(lastIdx)));
  }
}

function renderFormattedText(container, content) {
  const lines = String(content || "").replace(/\r\n/g, "\n").split("\n");
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (line.trimStart().startsWith("```")) {
      const lang = line.trimStart().slice(3).trim();
      const codeLines = [];
      i += 1;
      while (i < lines.length && !lines[i].trimStart().startsWith("```")) {
        codeLines.push(lines[i]);
        i += 1;
      }
      i += 1;

      const codeText = codeLines.join("\n");
      const block = document.createElement("div");
      block.className = "msg-code-block";

      const head = document.createElement("div");
      head.className = "msg-code-head";
      const langSpan = document.createElement("span");
      langSpan.textContent = lang || "code";
      const copyCodeBtn = document.createElement("button");
      copyCodeBtn.type = "button";
      copyCodeBtn.className = "msg-copy-btn";
      copyCodeBtn.textContent = "Copy";
      copyCodeBtn.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(codeText);
          copyCodeBtn.textContent = "Copied";
          setTimeout(() => {
            copyCodeBtn.textContent = "Copy";
          }, 1500);
        } catch {
          // ignore clipboard errors
        }
      });
      head.appendChild(langSpan);
      head.appendChild(copyCodeBtn);

      const pre = document.createElement("pre");
      const codeEl = document.createElement("code");
      codeEl.textContent = codeText;
      pre.appendChild(codeEl);

      block.appendChild(head);
      block.appendChild(pre);
      container.appendChild(block);
      continue;
    }

    if (!line.trim()) {
      i += 1;
      continue;
    }

    const headingMatch = /^(#{1,3})\s+(.+)$/.exec(line);
    if (headingMatch) {
      const tag = `h${headingMatch[1].length}`;
      const h = document.createElement(tag);
      appendInlineNodes(h, headingMatch[2]);
      container.appendChild(h);
      i += 1;
      continue;
    }

    if (/^\s*[-*]\s+/.test(line)) {
      const ul = document.createElement("ul");
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
        const li = document.createElement("li");
        appendInlineNodes(li, lines[i].replace(/^\s*[-*]\s+/, ""));
        ul.appendChild(li);
        i += 1;
      }
      container.appendChild(ul);
      continue;
    }

    if (/^\s*\d+\.\s+/.test(line)) {
      const ol = document.createElement("ol");
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        const li = document.createElement("li");
        appendInlineNodes(li, lines[i].replace(/^\s*\d+\.\s+/, ""));
        ol.appendChild(li);
        i += 1;
      }
      container.appendChild(ol);
      continue;
    }

    const paraLines = [];
    while (
      i < lines.length &&
      lines[i].trim() !== "" &&
      !lines[i].trimStart().startsWith("```") &&
      !/^(#{1,3})\s+/.test(lines[i]) &&
      !/^\s*[-*]\s+/.test(lines[i]) &&
      !/^\s*\d+\.\s+/.test(lines[i])
    ) {
      paraLines.push(lines[i]);
      i += 1;
    }
    const p = document.createElement("p");
    appendInlineNodes(p, paraLines.join("\n"));
    container.appendChild(p);
  }
}

function appendMessageEl(role, content, image = null) {
  if (!chatStream) return;
  const div = document.createElement("div");
  div.className = `msg ${role}`;

  if (image && image.base64) {
    const imgEl = document.createElement("img");
    imgEl.className = "msg-image";
    imgEl.src = `data:${image.mime_type || "image/png"};base64,${image.base64}`;
    imgEl.alt = image.filename || "Uploaded image";
    div.appendChild(imgEl);
  }

  const textEl = document.createElement("div");
  textEl.className = "msg-text";
  if (role === "assistant") {
    renderFormattedText(textEl, content);
  } else {
    textEl.textContent = content;
  }
  div.appendChild(textEl);

  if (role === "assistant") {
    const actionsRow = document.createElement("div");
    actionsRow.className = "msg-actions";

    const speakBtn = document.createElement("button");
    speakBtn.type = "button";
    speakBtn.className = "msg-speak-btn";
    speakBtn.dataset.speaking = "false";
    speakBtn.setAttribute("aria-label", "Listen in female voice");
    speakBtn.title = "Listen in female voice";
    speakBtn.innerHTML = `
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon>
        <path d="M15.54 8.46a5 5 0 0 1 0 7.07"></path>
      </svg>
      <span>Voice</span>
    `;
    speakBtn.addEventListener("click", () => speakFemaleVoice(content, speakBtn));

    const copyBtn = document.createElement("button");
    copyBtn.type = "button";
    copyBtn.className = "msg-copy-btn";
    copyBtn.setAttribute("aria-label", "Copy message");
    copyBtn.textContent = "Copy";
    copyBtn.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(content);
        copyBtn.textContent = "Copied";
        setTimeout(() => {
          copyBtn.textContent = "Copy";
        }, 1500);
      } catch {
        // ignore clipboard denial
      }
    });

    actionsRow.appendChild(speakBtn);
    actionsRow.appendChild(copyBtn);
    div.appendChild(actionsRow);
  }

  chatStream.appendChild(div);
  chatStream.scrollTop = chatStream.scrollHeight;
}

function renderMessages() {
  if (!chatStream) return;
  chatStream.innerHTML = "";

  const thread = getActiveThread();

  if (!thread || !Array.isArray(thread.messages) || thread.messages.length === 0) {
    appendMessageEl("assistant", DEFAULT_GREETING);
    return;
  }

  for (const m of thread.messages) {
    appendMessageEl(m.role, m.content, m.image || null);
  }
}

function startInlineRename(li, thread) {
  if (!li || !thread || li.querySelector(".thread-rename-input")) return;
  const titleSpan = li.querySelector(".thread-title");
  if (!titleSpan) return;

  const input = document.createElement("input");
  input.type = "text";
  input.value = thread.title || "New Chat";
  input.className = "thread-rename-input";
  input.setAttribute("aria-label", "Rename thread");
  input.style.cssText =
    "flex:1;min-width:0;border:1px solid #d1684e;border-radius:8px;padding:3px 7px;font:inherit;font-size:0.84rem;background:#fff;color:#2b211b;outline:none;";

  let finished = false;

  const commit = async (save) => {
    if (finished) return;
    finished = true;

    const nextTitle = input.value.trim().slice(0, 60);
    if (save && nextTitle && nextTitle !== thread.title) {
      thread.title = nextTitle;
      try {
        await fetch(`/api/threads/${encodeURIComponent(thread.id)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ title: nextTitle }),
        });
      } catch (err) {
        console.error("Failed to rename thread:", err);
      }
    }
    renderThreads();
  };

  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      commit(true);
    } else if (e.key === "Escape") {
      e.preventDefault();
      commit(false);
    }
  });

  input.addEventListener("blur", () => commit(true));

  titleSpan.replaceWith(input);
  input.focus();
  input.select();
}

function renderThreads() {
  if (!threadList) return;
  threadList.innerHTML = "";

  const query = state.searchQuery.trim().toLowerCase();
  const filtered = query
    ? state.threads.filter((t) => {
        const titleMatch = (t.title || "New Chat").toLowerCase().includes(query);
        const messageMatch = Array.isArray(t.messages)
          ? t.messages.some((m) => (m.content || "").toLowerCase().includes(query))
          : false;
        return titleMatch || messageMatch;
      })
    : state.threads;

  if (filtered.length === 0) {
    const empty = document.createElement("li");
    empty.className = "thread-empty";
    empty.textContent = query ? "No matching threads." : "No conversations yet.";
    empty.style.cssText =
      "padding:10px;font-size:0.8rem;color:#756256;text-align:center;";
    threadList.appendChild(empty);
    return;
  }

  for (const thread of filtered) {
    const li = document.createElement("li");
    li.className = `thread-item${thread.id === state.activeThreadId ? " active" : ""}`;

    const titleSpan = document.createElement("span");
    titleSpan.className = "thread-title";
    titleSpan.textContent = thread.title || "New Chat";
    titleSpan.title = `${thread.title || "New Chat"} (double-click or click pencil to rename)`;

    titleSpan.addEventListener("click", () => {
      if (state.isSending) return;
      state.activeThreadId = thread.id;
      renderThreads();
      renderMessages();
      closeMobileDrawer();
    });

    titleSpan.addEventListener("dblclick", (e) => {
      e.stopPropagation();
      if (state.isSending) return;
      startInlineRename(li, thread);
    });

    const actions = document.createElement("div");
    actions.className = "thread-actions";

    const renameBtn = document.createElement("button");
    renameBtn.type = "button";
    renameBtn.className = "thread-rename-btn";
    renameBtn.setAttribute("aria-label", `Rename ${thread.title || "thread"}`);
    renameBtn.title = "Rename conversation";
    renameBtn.innerHTML = `
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M12 20h9"></path>
        <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"></path>
      </svg>
    `;

    renameBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      if (state.isSending) return;
      startInlineRename(li, thread);
    });

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "thread-delete-btn";
    delBtn.setAttribute("aria-label", `Delete ${thread.title || "thread"}`);
    delBtn.textContent = "×";

    delBtn.addEventListener("click", async (e) => {
      e.stopPropagation();
      if (state.isSending) return;
      await deleteThread(thread.id);
    });

    actions.appendChild(renameBtn);
    actions.appendChild(delBtn);

    li.appendChild(titleSpan);
    li.appendChild(actions);
    threadList.appendChild(li);
  }
}

function renderMemories() {
  if (!memoryList) return;
  memoryList.innerHTML = "";

  for (const mem of state.memories) {
    const li = document.createElement("li");
    li.className = "memory-chip";

    const span = document.createElement("span");
    span.textContent = mem.text;
    span.title = mem.text;

    const btn = document.createElement("button");
    btn.type = "button";
    btn.setAttribute("aria-label", `Remove memory: ${mem.text}`);
    btn.textContent = "×";
    btn.addEventListener("click", () => deleteMemory(mem.id));

    li.appendChild(span);
    li.appendChild(btn);
    memoryList.appendChild(li);
  }
}

const INITIAL_GREETING = "Hello. What's on your mind today?";

async function createNewChatThread() {
  const newThread = {
    id: uid("thread"),
    title: "New Chat",
    messages: [
      {
        role: "assistant",
        content: INITIAL_GREETING,
      },
    ],
  };

  state.threads.unshift(newThread);
  state.activeThreadId = newThread.id;
  renderThreads();
  renderMessages();

  try {
    await fetch("/api/threads", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(newThread),
    });
  } catch (err) {
    console.error("Failed to persist new thread:", err);
  }
}

async function deleteThread(threadId) {
  state.threads = state.threads.filter((t) => t.id !== threadId);

  if (state.activeThreadId === threadId) {
    state.activeThreadId = state.threads[0]?.id || null;
  }

  renderThreads();
  renderMessages();

  try {
    await fetch(`/api/threads/${encodeURIComponent(threadId)}`, {
      method: "DELETE",
    });
  } catch (err) {
    console.error("Failed to delete thread:", err);
  }
}

async function addMemory() {
  if (!memoryInput) return;
  const text = memoryInput.value.trim();
  if (!text) return;

  const item = { id: uid("mem"), text };
  state.memories.push(item);
  memoryInput.value = "";
  renderMemories();

  try {
    await fetch("/api/memories", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(item),
    });
  } catch (err) {
    console.error("Failed to save memory:", err);
  }
}

async function deleteMemory(memoryId) {
  state.memories = state.memories.filter((m) => m.id !== memoryId);
  renderMemories();

  try {
    await fetch(`/api/memories/${encodeURIComponent(memoryId)}`, {
      method: "DELETE",
    });
  } catch (err) {
    console.error("Failed to delete memory:", err);
  }
}

async function handleSendMessage(rawText) {
  const text = rawText.trim();
  if (!text || state.isSending) return;

  stopSpeech();

  let thread = getActiveThread();
  if (!thread) {
    thread = {
      id: uid("thread"),
      title: deriveTitleFromText(text),
      messages: [],
    };
    state.threads.unshift(thread);
    state.activeThreadId = thread.id;
  } else if (thread.title === "New Chat" && !thread.messages.some((m) => m.role === "user")) {
    thread.title = deriveTitleFromText(text);
  }

  const attachmentToSend = pendingAttachment;
  pendingAttachment = null;

  const imagePayload =
    attachmentToSend && attachmentToSend.kind === "image" && attachmentToSend.base64
      ? {
          filename: attachmentToSend.filename,
          mime_type: attachmentToSend.mime_type || "image/png",
          base64: attachmentToSend.base64,
        }
      : null;

  thread.messages.push({
    role: "user",
    content: text,
    image: imagePayload,
  });

  renderThreads();
  renderMessages();
  setThinking(true);

  try {
    const res = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        thread_id: thread.id,
        title: thread.title,
        messages: thread.messages.map((m) => ({ role: m.role, content: m.content })),
        memories: state.memories,
        attachment: attachmentToSend,
      }),
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.detail || `Request failed (${res.status})`);
    }

    if (typeof data.title === "string" && data.title.trim()) {
      thread.title = data.title;
      renderThreads();
    }
    const reply = typeof data.reply === "string" ? data.reply : "";
    thread.messages.push({ role: "assistant", content: reply });
    renderMessages();
  } catch (err) {
    appendMessageEl("error", err.message || "Could not reach OS1.");
  } finally {
    setThinking(false);
    userInput?.focus();
  }
}

async function handleDocumentUpload(file) {
  if (!file || state.isSending) return;

  setThinking(true);
  try {
    const formData = new FormData();
    formData.append("file", file);

    const res = await fetch("/api/upload", {
      method: "POST",
      body: formData,
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.detail || `Upload failed (${res.status})`);
    }

    const filename = data.filename || file.name;

    if (data.kind === "image" && data.base64) {
      pendingAttachment = {
        kind: "image",
        filename,
        mime_type: data.mime_type || "image/png",
        base64: data.base64,
      };
      setThinking(false);
      await handleSendMessage(`Please inspect this image: ${filename}`);
      return;
    }

    const excerpt = typeof data.text === "string" ? data.text.slice(0, 6000) : "";
    setThinking(false);
    await handleSendMessage(`Uploaded file (${filename}):\n\n${excerpt}`);
  } catch (err) {
    pendingAttachment = null;
    setThinking(false);
    appendMessageEl("error", err.message || "Could not upload document.");
  }
}

async function loadInitialState() {
  try {
    const res = await fetch("/api/state");
    if (res.ok) {
      const data = await res.json();
      state.threads = Array.isArray(data.threads) ? data.threads : [];
      state.memories = Array.isArray(data.memories) ? data.memories : [];
      state.activeThreadId = state.threads[0]?.id || null;
    }
  } catch (err) {
    console.error("Failed to load state:", err);
  } finally {
    renderThreads();
    renderMemories();
    renderMessages();

    let pressStarted = false;

    const onDown = () => {
      pressStarted = true;
    };

    const onUp = () => {
      if (!pressStarted) return;
      pressStarted = false;
      loadingScreen?.removeEventListener("mousedown", onDown);
      loadingScreen?.removeEventListener("touchstart", onDown);
      window.removeEventListener("mouseup", onUp);
      window.removeEventListener("touchend", onUp);
      hideLoadingScreen();
    };

    loadingScreen?.addEventListener("mousedown", onDown);
    loadingScreen?.addEventListener("touchstart", onDown, { passive: true });
    window.addEventListener("mouseup", onUp);
    window.addEventListener("touchend", onUp);
  }
}

// Event Listeners
composer?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!userInput) return;
  const text = userInput.value;
  userInput.value = "";
  await handleSendMessage(text);
});

uploadDocBtn?.addEventListener("click", () => {
  if (!state.isSending) docInput?.click();
});

docInput?.addEventListener("change", async (e) => {
  const file = e.target.files?.[0];
  e.target.value = "";
  if (file) await handleDocumentUpload(file);
});

composer?.addEventListener("dragover", (e) => {
  e.preventDefault();
  composer.classList.add("drag-over");
});

composer?.addEventListener("dragleave", () => {
  composer.classList.remove("drag-over");
});

composer?.addEventListener("drop", async (e) => {
  e.preventDefault();
  composer.classList.remove("drag-over");
  const file = e.dataTransfer?.files?.[0];
  if (file) await handleDocumentUpload(file);
});

newChatBtn?.addEventListener("click", () => {
  if (!state.isSending) createNewChatThread();
});

threadSearch?.addEventListener("input", (e) => {
  state.searchQuery = e.target.value || "";
  renderThreads();
});

toggleSidebarBtn?.addEventListener("click", () => {
  sidebar?.classList.toggle("collapsed");
  syncMobileBackdrop();
});

sidebarBackdrop?.addEventListener("click", () => {
  closeMobileDrawer();
});

window.addEventListener("resize", () => {
  syncMobileBackdrop();
});

clearChatBtn?.addEventListener("click", async () => {
  if (state.isSending) return;
  const thread = getActiveThread();
  if (!thread) {
    renderMessages();
    return;
  }

  await deleteThread(thread.id);
  await createNewChatThread();
});

addMemoryBtn?.addEventListener("click", () => addMemory());

memoryInput?.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    addMemory();
  }
});

// Boot
window.addEventListener("DOMContentLoaded", () => {
  if (isMobileViewport()) {
    sidebar?.classList.add("collapsed");
  }
  syncMobileBackdrop();
  initThreeLoader();
  loadInitialState();
});
