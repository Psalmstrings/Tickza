import axios from 'axios';
import { getSafeRedirectPath, buildRedirectQuery } from './redirectHelper.js';

const baseURL = import.meta.env.VITE_API_URL || 'http://localhost:5090/api' ;
const api = axios.create({
  baseURL,
  timeout: 30000,
});

api.interceptors.request.use(config => {
  const token = localStorage.getItem('tickapp_token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

api.interceptors.response.use(
  res => res,
  err => {
    if (err.response?.status === 401) {
      localStorage.removeItem('tickapp_token');
      const lowerPath = window.location.pathname.toLowerCase();
      if (lowerPath !== '/login' && lowerPath !== '/register' && lowerPath !== '/verify-email') {
        const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
        const safeRedirect = getSafeRedirectPath(currentUrl, '');
        window.location.href = `/login${buildRedirectQuery(safeRedirect)}`;
      }
    }
    return Promise.reject(err);
  }
);

export default api;
