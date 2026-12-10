(() => {
  const defaultMinutes = 25;
  const validMinutes = value => Number.isInteger(value) && value >= 1 && value <= 180;

  function preferenceKey(ownerId) {
    if (typeof ownerId !== 'string' || !/^[1-9]\d*$/.test(ownerId)) {
      throw new Error('FOCUS_OWNER_REQUIRED');
    }
    const {web_origin} = FocurveDeploymentBinding.config();
    return `focurve.focus.minutes:${web_origin}:${ownerId}`;
  }

  window.FocurveFocusPreference = Object.freeze({
    async read(ownerId) {
      const key = preferenceKey(ownerId);
      const value = (await chrome.storage.local.get(key))[key];
      return validMinutes(value) ? value : defaultMinutes;
    },
    async write(ownerId, minutes) {
      const key = preferenceKey(ownerId);
      if (!validMinutes(minutes)) throw new Error('INVALID_FOCUS_MINUTES');
      await chrome.storage.local.set({[key]: minutes});
    }
  });
})();
