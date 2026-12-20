try {
  if (localStorage.getItem('nightsky_scotopic') === 'true') {
    document.documentElement.classList.add('scotopic-mode');
    document.documentElement.setAttribute('data-theme', 'scotopic');
  }
} catch (e) {}
