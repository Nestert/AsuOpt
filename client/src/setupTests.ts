import { TextEncoder, TextDecoder } from 'node:util';
import 'whatwg-fetch';
Object.assign(globalThis, { TextEncoder, TextDecoder, ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } });
Object.defineProperty(window, 'matchMedia', { writable: true, value: (query: string) => ({ matches: false, media: query, onchange: null, addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false }) });
// jest-dom adds custom jest matchers for asserting on DOM nodes.
// allows you to do things like:
// expect(element).toHaveTextContent(/react/i)
// learn more: https://github.com/testing-library/jest-dom
import '@testing-library/jest-dom';

// Mock antd locale imports
jest.mock('antd/es/locale/ru_RU', () => ({}));
jest.mock('antd/lib/locale/ru_RU', () => ({}));

// Mock console.error to suppress antd warnings in tests
const originalError = console.error;
beforeAll(() => {
  console.error = (...args: any[]) => {
    if (typeof args[0] === 'string' && args[0].includes('Warning: [rc-collapse]')) {
      return;
    }
    originalError.call(console, ...args);
  };
});

afterAll(() => {
  console.error = originalError;
});
