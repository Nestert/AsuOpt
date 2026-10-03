module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  roots: ['<rootDir>/src', '<rootDir>/tests'],
  testMatch: ['**/__tests__/**/*.test.ts', '**/?(*.)+(spec|test).ts'],
  transform: {
    '^.+\\.ts$': 'ts-jest',
    '^.+\\.js$': ['babel-jest', { plugins: ['@babel/plugin-transform-modules-commonjs'] }],
  },
  // Puppeteer 25 publishes ESM; production Node 24 supports it natively.
  // Jest 29 needs only these browser dependencies converted for its sandbox.
  transformIgnorePatterns: ['/node_modules/(?!(puppeteer|puppeteer-core|@puppeteer/browsers|chromium-bidi)/)'],
  collectCoverageFrom: [
    'src/**/*.ts',
    '!src/**/*.d.ts',
    '!src/scripts/**',
    '!src/migrations/**'
  ],
  coverageDirectory: 'coverage',
  coverageReporters: ['text', 'lcov', 'html'],
   coverageThreshold: {
     global: {
       branches: 10,
       functions: 20,
       lines: 20,
       statements: 20
     }
   },
  setupFilesAfterEnv: ['<rootDir>/tests/setup.ts']
};
