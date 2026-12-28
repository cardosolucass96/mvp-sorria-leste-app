// Clientes é pesquisado diretamente ou pelo alias c nas telas de atendimento.
export function buscaCliente(termo: string, restrito: boolean, alias: '' | 'c.' = 'c.') {
  const texto = termo.trim();
  const like = '%' + (alias ? texto : texto.toLowerCase()).replace(/[!%_]/g, '!$&') + '%';
  const campos = [alias ? 'c.nome' : 'LOWER(nome)'];
  if (!restrito) {
    campos.push(alias + 'cpf', alias + 'telefone');
    if (!alias) campos.push('email');
  }
  const partes = campos.map(campo => `${campo} LIKE ? ESCAPE '!'`);
  const params = campos.map(() => like);
  // O LIKE do SQLite não trata acentos. O padrão continua parametrizado.
  const nome = texto.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  if (/[aeioucn]/.test(nome) && !/[?*\[\]]/.test(nome)) {
    const letras: Record<string, string> = {
      a: 'aáàâãäÁÀÂÃÄ', e: 'eéêèëÉÊÈË', i: 'iíìîïÍÌÎÏ',
      o: 'oóôõòöÓÔÕÒÖ', u: 'uúùûüÚÙÛÜ', c: 'cçÇ', n: 'nñÑ',
    };
    partes.push(`LOWER(${alias}nome) GLOB ?`);
    params.push('*' + nome.replace(/[aeioucn]/g, letra => '[' + letras[letra] + ']') + '*');
  }
  const digitos = texto.replace(/\D/g, '');
  if (!restrito && digitos && /^[\d\s()+./-]+$/.test(texto)) {
    for (const campo of ['cpf', 'telefone']) {
      // Também encontra trechos que atravessam a máscara, como 85 em 8.5.
      const numero = [' ', '.', '-', '(', ')', '+', '/', '\u00a0'].reduce(
        (expr, sep) => `replace(${expr}, '${sep}', '')`, alias + campo
      );
      partes.push(`instr(${numero}, ?) > 0`);
      params.push(digitos);
    }
  }
  return { sql: partes.join(' OR '), params };
}
