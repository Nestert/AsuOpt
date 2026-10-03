export const runtimeConfig = {
  apiUrl: import.meta.env.VITE_API_URL || '/api',
  showTestCredentials: import.meta.env.VITE_SHOW_TEST_CREDENTIALS === 'true',
};
