// Separa a admissão por tipo. Fila cheia pede nova tentativa e não aprova trabalho.
export function limitHash(hash, capacity) {
  let active = 0;
  return async (...args) => {
    if (active >= capacity) throw new Error('verificador ocupado');
    active++;
    try {
      const result = await hash(...args);
      if (result?.length !== 32) throw new Error('resultado do verificador indisponível');
      return result;
    } finally {
      active--;
    }
  };
}
