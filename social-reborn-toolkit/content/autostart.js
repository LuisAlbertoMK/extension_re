// content/autostart.js — orders the autostart queue: resources -> meat -> social.
// Each module asks __srTurn(id) before starting and calls __srFinish(id) when its
// session ends, so the next one starts instead of three modules fighting for the mouse.
(() => {
  'use strict';
  window.__srDone = Object.create(null);
  window.__srPlan = [];
  window.__srPlanReady = false;
  window.__srTurn = (id) => {
    if (!window.__srPlanReady) return false;
    const i = window.__srPlan.indexOf(id);
    return i < 0 || window.__srPlan.slice(0, i).every((p) => window.__srDone[p]);
  };
  window.__srFinish = (id) => { window.__srDone[id] = true; };
  chrome.storage.local.get(['resAutoStart', 'meatAutoStart', 'socAutoStart'], (s) => {
    window.__srPlan = [['res', 'resAutoStart'], ['meat', 'meatAutoStart'], ['soc', 'socAutoStart']]
      .filter(([, k]) => s[k]).map(([id]) => id);
    window.__srPlanReady = true;
  });
})();
