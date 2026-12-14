(() => {
  const script = document.currentScript;
  const active = script ? script.getAttribute('data-active') : '';
  const page = document.querySelector('.page');
  if (!page) return;

  const navItems = [
    { id: 'home', label: 'Home', href: '/' },
    { id: 'privacy', label: 'Privacy', href: '/privacy' },
    { id: 'terms', label: 'Terms', href: '/terms' },
  ];

  const header = document.createElement('header');
  header.className = 'topbar';
  header.innerHTML =
    '<a class="brand" href="/"><img src="/logo.png" alt="Doop" /><span>Doop</span></a>' +
    '<nav class="nav">' +
    navItems
      .map(
        (n) =>
          `<a${n.id === active ? ' class="active"' : ''} href="${n.href}">${n.label}</a>`
      )
      .join('') +
    '</nav>';

  const footer = document.createElement('footer');
  footer.className = 'footer';
  footer.innerHTML =
    '<div>Made by <a href="https://biranchikulesika.com">Biranchi Kulesika</a></div>';

  page.prepend(header);
  page.append(footer);
})();
