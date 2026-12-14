/**
 * Zero-Knowledge Encryption Utilities
 * Uses Web Crypto API for AES-256-GCM encryption
 * Key is stored in URL fragment (never sent to server)
 */

/**
 * Encrypt a scenario for sharing
 * @returns encrypted blob and base64-encoded key for URL fragment
 */
export async function encryptScenario(scenario: object): Promise<{
  encryptedBlob: ArrayBuffer;
  key: string;
}> {
  // Generate random AES-256 key
  const key = await crypto.subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    true, // extractable for URL fragment
    ['encrypt', 'decrypt']
  );

  // Generate random 12-byte IV
  const iv = crypto.getRandomValues(new Uint8Array(12));

  // Encrypt the scenario
  const data = new TextEncoder().encode(JSON.stringify(scenario));
  const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, data);

  // Export key for URL fragment
  const exportedKey = await crypto.subtle.exportKey('raw', key);

  // Combine IV + ciphertext into single blob
  const blob = new Uint8Array(iv.length + encrypted.byteLength);
  blob.set(iv, 0);
  blob.set(new Uint8Array(encrypted), iv.length);

  // Base64url encode the key for URL-safe fragment
  const keyString = base64UrlEncode(new Uint8Array(exportedKey));

  return { encryptedBlob: blob.buffer, key: keyString };
}

/**
 * Decrypt a scenario from encrypted blob and key
 * @param encryptedBlob - The encrypted data (IV + ciphertext)
 * @param keyString - Base64url-encoded key from URL fragment
 */
export async function decryptScenario(
  encryptedBlob: ArrayBuffer,
  keyString: string
): Promise<object> {
  // Decode key from URL fragment
  const keyData = base64UrlDecode(keyString);

  // Import the key
  const key = await crypto.subtle.importKey(
    'raw',
    keyData.buffer as ArrayBuffer,
    'AES-GCM',
    false,
    ['decrypt']
  );

  // Extract IV and ciphertext
  const blob = new Uint8Array(encryptedBlob);
  const iv = blob.slice(0, 12);
  const ciphertext = blob.slice(12);

  // Decrypt
  const decrypted = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext);

  return JSON.parse(new TextDecoder().decode(decrypted));
}

/**
 * Base64url encode (URL-safe base64)
 */
function base64UrlEncode(data: Uint8Array): string {
  // Relay snapshots can contain several megabytes. Spread only a bounded
  // slice, and align each slice to 3 bytes so padding occurs once at the end.
  const chunkBytes = 16_383;
  const chunks: string[] = [];
  for (let offset = 0; offset < data.length; offset += chunkBytes) {
    const binary = String.fromCharCode(...data.subarray(offset, offset + chunkBytes));
    chunks.push(btoa(binary).replace(/\+/g, '-').replace(/\//g, '_'));
  }
  return chunks.join('').replace(/=+$/, '');
}

/**
 * Base64url decode
 */
function base64UrlDecode(str: string): Uint8Array {
  // Restore standard base64
  let base64 = str.replace(/-/g, '+').replace(/_/g, '/');
  // Add padding if needed
  while (base64.length % 4) {
    base64 += '=';
  }
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

/**
 * Convert ArrayBuffer to base64 for storage/transport
 */
export function arrayBufferToBase64(buffer: ArrayBuffer): string {
  return base64UrlEncode(new Uint8Array(buffer));
}

/**
 * Convert base64 back to ArrayBuffer
 */
export function base64ToArrayBuffer(base64: string): ArrayBuffer {
  return base64UrlDecode(base64).buffer as ArrayBuffer;
}
