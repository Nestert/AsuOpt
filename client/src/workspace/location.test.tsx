import { fireEvent, render, screen } from '@testing-library/react';
import { Navigation, useDraft, useUrl } from './location';

function Probe({ dirty = false, busy = false }) {
  const { params, change } = useUrl();
  useDraft(dirty, busy);
  return (
    <>
      <output>{params.toString()}</output>
      <button onClick={() => change({ project: 2, section: 'devices' })}>Перейти</button>
      <button onClick={() => change({ q: '002' }, true)}>Найти</button>
    </>
  );
}
beforeEach(() =>
  window.history.replaceState(null, '', '/?project=1&section=devices&device=7&branch=A&q=001&page=2'),
);
afterEach(() => {
  window.history.replaceState(null, '', '/');
  jest.restoreAllMocks();
});

test('project navigation discards old device and filters only after confirmation', () => {
  const confirm = jest.spyOn(window, 'confirm').mockReturnValue(false);
  render(
    <Navigation>
      <Probe dirty />
    </Navigation>,
  );
  fireEvent.click(screen.getByText('Найти'));
  expect(confirm).not.toHaveBeenCalled();
  expect(window.location.search).toContain('q=002');
  fireEvent.click(screen.getByText('Перейти'));
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(window.location.search).toContain('device=7');
  confirm.mockReturnValue(true);
  fireEvent.click(screen.getByText('Перейти'));
  expect(window.location.search).toBe('?project=2&section=devices');
});
test('pending saves block navigation and unload until the operation finishes', () => {
  const view = render(
    <Navigation>
      <Probe busy />
    </Navigation>,
  );
  fireEvent.click(screen.getByText('Перейти'));
  expect(window.location.search).toContain('project=1');
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  expect(event.defaultPrevented).toBe(true);
  view.rerender(
    <Navigation>
      <Probe />
    </Navigation>,
  );
  fireEvent.click(screen.getByText('Перейти'));
  expect(window.location.search).toContain('project=2');
});
test('back and forward use the complete location', () => {
  render(
    <Navigation>
      <Probe />
    </Navigation>,
  );
  window.history.replaceState(null, '', '/?project=4&section=board&mine=1');
  fireEvent(window, new PopStateEvent('popstate'));
  expect(screen.getByRole('status')).toHaveTextContent('project=4&section=board&mine=1');
});
