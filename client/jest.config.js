module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'jsdom',
  setupFilesAfterEnv: ['<rootDir>/src/setupTests.ts'],
  moduleNameMapper: {
    '^.*config/environment$': '<rootDir>/src/__mocks__/environment.ts',
    '^antd/es/locale/(.*)$': 'antd/lib/locale/$1',
    '\\.(css|less|scss|sass)$': 'identity-obj-proxy',
  },
  transform: { '^.+\\.(ts|tsx)$': ['ts-jest', { tsconfig: { jsx: 'react-jsx', module: 'CommonJS', target: 'ES2022', moduleResolution: 'node' } }] },
  testMatch: ['<rootDir>/src/**/*.(test|spec).(ts|tsx)'],
  collectCoverageFrom: ['src/**/*.{ts,tsx}', '!src/index.tsx', '!src/setupTests.ts', '!src/**/*.d.ts'],
};
