// Save-failure notice.
//
// When the Modulus agent can't save, it keeps the page working and says
// so only through its events (`initial-state-changed`, `connection-lost`,
// `session-expired`, `error`) and status accessors, while it quietly
// stops sending the learner's work to the server. This module turns that
// into a small notice at the bottom of the window, with a Retry button
// where the agent has a way to try again, and announces it to screen
// readers.
//
// The states and their precedence are the ones the agent's own widget
// distinguishes (getWidgetStatus in @modulus-learning/agent/ui/vanilla).

const NOTICES = {
  'session-expired': {
    text: "Your session has ended, so your work on this page isn't being saved. " +
      'Open this page again from your course to keep saving.',
  },
  'not-connected': {
    text: "This page couldn't connect to your course, so your work on it isn't being saved. " +
      'Open it again from your course to try again.',
  },
  'load-failed': {
    text: "Your saved work couldn't be loaded, so your work on this page isn't being saved.",
    retry: (agent) => agent.reloadInitialState(),
  },
  'connection-lost': {
    text: "The connection to the server was lost, so your latest work isn't saved yet.",
    retry: (agent) => agent.retry(),
  },
};

const SAVING_AGAIN = 'Your work is being saved again.';

// What is stopping the learner's work from being saved, as a NOTICES key,
// or null when nothing is. A page that wasn't opened from a course
// (auth status "none") has nothing to save, so it is never a problem.
export function saveProblem(agent) {
  const auth = agent.authStatus().status;
  if (auth === 'expired') return 'session-expired';
  if (auth === 'failed') return 'not-connected';
  if (auth !== 'authenticated') return null;
  if (!agent.isInitialStateLoaded()) return 'load-failed';
  if (agent.isConnectionLost()) return 'connection-lost';
  return null;
}

// Show the notice whenever `agent` reports a problem. boot() calls this
// before it waits for the agent, because the live region has to be in
// the page before anything is announced into it. An agent that can't
// report its connection status (such as the conformance kit's default
// mock) gets no notice.
export function watchSaveStatus(agent) {
  if (typeof document === 'undefined' || !document.body) return;
  if (typeof agent.authStatus !== 'function') return;

  const box = document.createElement('div');
  box.id = 'ximera-save-status';
  const message = document.createElement('p');
  message.id = 'ximera-save-status-message';
  message.setAttribute('role', 'status');
  message.setAttribute('aria-live', 'polite');
  box.appendChild(message);
  document.body.appendChild(box);

  let shown = null;        // NOTICES key on screen, or null
  let retrying = false;

  // A fresh node each time, so saying the same thing twice is announced
  // twice.
  function say(text) {
    const line = document.createElement('span');
    line.textContent = text;
    message.replaceChildren(line);
  }

  function update() {
    const problem = saveProblem(agent);
    if (problem === shown) return;
    box.querySelector('.ximera-retry-btn')?.remove();
    if (problem) {
      box.dataset.state = problem;
      say(NOTICES[problem].text);
      if (NOTICES[problem].retry) box.appendChild(retryButton(problem));
    } else {
      box.removeAttribute('data-state');
      say(SAVING_AGAIN);
    }
    shown = problem;
  }

  function retryButton(problem) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ximera-retry-btn';
    btn.textContent = 'Retry';
    btn.setAttribute('aria-describedby', message.id);
    btn.addEventListener('click', async () => {
      if (retrying) return;
      retrying = true;
      btn.setAttribute('aria-disabled', 'true');
      btn.textContent = 'Retrying…';
      try {
        await NOTICES[problem].retry(agent);
      } catch (err) {
        console.error('ximera-core: retrying to save failed', err);
      }
      retrying = false;
      update();
      // Still on screen: the retry didn't help. Say so again.
      if (btn.isConnected) {
        btn.removeAttribute('aria-disabled');
        btn.textContent = 'Retry';
        say(NOTICES[problem].text);
      }
    });
    return btn;
  }

  for (const event of [
    'ready', 'error', 'initial-state-changed',
    'connection-lost', 'connection-restored', 'session-expired',
  ]) {
    agent.on(event, update);
  }
  update();
}
