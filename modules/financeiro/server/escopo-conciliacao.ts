import 'server-only';
export async function resumo(valor: string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(valor));
  return Array.from(new Uint8Array(bytes), (n) => n.toString(16).padStart(2, '0')).join('');
}

// Autorização pontual, sem nomes ou identificadores de pacientes no código.
export async function escopoAutorizado(ids: number[]) {
  return (
    ids.length === 4 &&
    ids.every(Number.isSafeInteger) &&
    (await resumo(ids.join(':'))) === '544e713213cfcd3da7a8e496c72281b6c2cc0f495aa0bc96b6c66c97d9a935da'
  );
}
