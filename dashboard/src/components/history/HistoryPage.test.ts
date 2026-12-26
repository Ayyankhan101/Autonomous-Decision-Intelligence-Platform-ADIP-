import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { NO_LIST_FILTERS } from '../../lib/history';
import { FilterBar } from './HistoryPage';

describe('the date filters of Decision History', () => {
  const html = renderToStaticMarkup(createElement(FilterBar, { filters: NO_LIST_FILTERS, onChange: () => {}, onClear: () => {} }));

  it('say that the dates are UTC dates, because the server cuts the day at UTC', () => {
    expect(html).toContain('Stored from (UTC date)');
    expect(html).toContain('Stored to (UTC date)');
  });

  it('keep the other filters as they were', () => {
    for (const label of ['Search', 'Type', 'Zone', 'Policy result', 'Human decision', 'Case state', 'Source']) expect(html).toContain(`<span>${label}</span>`);
  });
});
