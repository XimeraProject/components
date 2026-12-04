// Save-failure notices adapted from XimeraProject/components#20.
// Observe the agent, but never mutate its state or trigger recovery.
// Connectivity alone cannot establish that a learner's outstanding work
// has been persisted. Keep a warning after recovery until a future,
// separately designed persistence-confirmation protocol can replace it.

const NOTICES = {
  'session-expired': {
    text: "Your session has ended, so your work on this page isn't being saved. " +
      'Keep this page open and contact your instructor for help.',
  },
  'not-connected': {
    text: "This page couldn't connect to your course, so your work on it isn't being saved. " +
      'Keep this page open and contact your instructor for help.',
  },
  'load-failed': {
    text: "Your saved work couldn't be loaded. Saving your current work cannot be confirmed.",
  },
  'connection-lost': {
    text: "The connection to the server was lost. Your latest work may not have been saved.",
  },
};

const RECOVERED = 'The agent no longer reports a connection or loading problem, but earlier work may not have been saved. Keep this page open if you need help.';

export function saveProblem(agent, ready = true) {
  const auth = agent.authStatus().status;
  if (auth === 'expired') return 'session-expired';
  if (auth === 'failed') return 'not-connected';
  if (auth !== 'authenticated') return null;
  if (ready && !agent.isInitialStateLoaded()) return 'load-failed';
  if (agent.isConnectionLost()) return 'connection-lost';
  return null;
}

export function watchSaveStatus(agent) {
  if (typeof document === 'undefined' || !document.body) return;
  if (['authStatus', 'isInitialStateLoaded', 'isConnectionLost', 'on', 'onReady']
      .some(name => typeof agent[name] !== 'function')) return;
  if (document.getElementById('ximera-save-status')) return;

  const box = document.createElement('div');
  box.id = 'ximera-save-status';
  const message = document.createElement('p');
  message.id = 'ximera-save-status-message';
  message.setAttribute('role', 'status');
  message.setAttribute('aria-live', 'polite');
  box.appendChild(message);
  document.body.appendChild(box);

  let shown = null;
  let ready = false;
  function update() {
    const problem = saveProblem(agent, ready);
    // Do not imply that restored connectivity confirms persistence.
    const next = problem ?? (shown === null ? null : 'unconfirmed');
    if (next === shown) return;
    shown = next;
    if (next === null) return;
    box.dataset.state = next;
    const line = document.createElement('span');
    line.textContent = next === 'unconfirmed' ? RECOVERED : NOTICES[next].text;
    message.replaceChildren(line);
  }

  for (const event of ['error', 'initial-state-changed',
    'connection-lost', 'connection-restored', 'session-expired']) {
    agent.on(event, update);
  }
  agent.onReady(() => { ready = true; update(); });
  update();
}
