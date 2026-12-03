// Pemetaan template dashboard ke balasan chatbot wa-api.

/**
 * Isi template dalam bentuk `replyMessage` aturan chatbot wa-api.
 *
 * Padanan PHP-nya `CrmController::balasanChatbot()`, dipakai saat template
 * diubah supaya salinan di aturan ikut diperbarui. Keduanya harus menghasilkan
 * bentuk yang sama.
 */
export function balasanDariTemplate(tpl) {
  if (!tpl) return null;
  if (tpl.messageType === 'media') {
    return {
      type: 'media',
      mediaUrl: tpl.mediaUrl,
      mediaType: tpl.mediaType || 'image',
      fileName: tpl.fileName || null,
      text: tpl.content ? tpl.content : null,
    };
  }
  if (tpl.messageType === 'location') {
    const loc = tpl.location || {};
    return {
      type: 'location',
      location: {
        latitude: Number(loc.latitude) || 0,
        longitude: Number(loc.longitude) || 0,
        name: loc.name || null,
        address: loc.address || null,
      },
    };
  }
  return { type: 'text', text: tpl.content };
}

/** Bentuk balasan sebuah aturan, termasuk aturan lama tanpa replyMessage. */
export function balasanAturan(flow) {
  if (flow?.replyMessage) return flow.replyMessage;
  if (flow?.replyMediaUrl) return { type: 'media', mediaUrl: flow.replyMediaUrl, mediaType: 'image', text: flow.replyText || null };
  return { type: 'text', text: flow?.replyText || '' };
}

export const JENIS_COCOK = [
  { value: 'keyword', label: 'Kata kunci', hint: 'Pisahkan dengan koma; cocok bila salah satu kata muncul utuh.' },
  { value: 'exact', label: 'Persis sama', hint: 'Seluruh pesan harus sama persis (huruf besar/kecil diabaikan).' },
  { value: 'contains', label: 'Mengandung', hint: 'Cocok bila teks ini muncul di mana saja dalam pesan.' },
  { value: 'regex', label: 'Regex', hint: 'Pola regular expression, untuk pengguna mahir.' },
];

export function labelCocok(v) {
  return JENIS_COCOK.find((j) => j.value === v)?.label ?? v;
}
