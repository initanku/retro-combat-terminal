import axios from "axios";

const baseURL =
  (import.meta.env.VITE_API_URL as string | undefined) ?? "http://localhost:5000";

const api = axios.create({ baseURL });

api.interceptors.request.use((config) => {
  if (typeof window !== "undefined") {
    const token = window.localStorage.getItem("token");
    if (token) {
      config.headers = config.headers ?? {};
      (config.headers as Record<string, string>).Authorization = `Bearer ${token}`;
    }
  }
  return config;
});

export default api;
export { baseURL };