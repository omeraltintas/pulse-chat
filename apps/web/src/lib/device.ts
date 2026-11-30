import { uuid } from "./utils";

const KEY = "chat.device_id";
let memoryId: string | null = null;

/**
 * Hafif kimlik: sunucu tarafında şifre/session yok, cihaz başına kalıcı bir
 * UUID kimliği kullanıyoruz. Gerçek auth M1b'de eklenecek.
 */
export function getDeviceId(): string {
  if (memoryId) return memoryId;

  try {
    const existing = localStorage.getItem(KEY);
    if (existing && /^[0-9a-f-]{36}$/i.test(existing)) {
      memoryId = existing;
      return existing;
    }
    const created = uuid();
    localStorage.setItem(KEY, created);
    memoryId = created;
    return created;
  } catch {
    memoryId = uuid();
    return memoryId;
  }
}
