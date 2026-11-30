interface TabOptions {
  onSelect?: (tab: HTMLElement) => void;
}

export function connectTabs(list: HTMLElement, options: TabOptions = {}) {
  const tabs = Array.from(list.querySelectorAll<HTMLElement>('[role="tab"]'));
  const getPanel = (tab: HTMLElement) => document.getElementById(tab.getAttribute('aria-controls') ?? '');

  function select(selected: HTMLElement, fromUser = false) {
    const previous = tabs.find((tab) => tab.getAttribute('aria-selected') === 'true');
    const moveFocus = previous && previous !== selected
      && (previous === document.activeElement || getPanel(previous)?.contains(document.activeElement));
    for (const tab of tabs) {
      const active = tab === selected;
      tab.setAttribute('aria-selected', String(active));
      tab.tabIndex = active ? 0 : -1;
      const panel = getPanel(tab);
      if (panel) panel.hidden = !active;
    }
    if (moveFocus) selected.focus();
    if (fromUser) options.onSelect?.(selected);
  }

  for (const [index, tab] of tabs.entries()) {
    tab.addEventListener('click', (event) => {
      if (event instanceof MouseEvent && (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)) return;
      event.preventDefault();
      select(tab, true);
    });
    tab.addEventListener('keydown', (event) => {
      const vertical = list.getAttribute('aria-orientation') === 'vertical';
      let next: HTMLElement | undefined;
      if (event.key === (vertical ? 'ArrowDown' : 'ArrowRight')) next = tabs[(index + 1) % tabs.length];
      if (event.key === (vertical ? 'ArrowUp' : 'ArrowLeft')) next = tabs[(index + tabs.length - 1) % tabs.length];
      if (event.key === 'Home') next = tabs[0];
      if (event.key === 'End') next = tabs.at(-1);
      if (event.key === ' ' && tab instanceof HTMLAnchorElement) next = tab;
      if (!next) return;
      event.preventDefault();
      select(next, true);
      next.focus();
    });
  }

  return { tabs, select };
}
