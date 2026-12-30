// Clientes é pesquisado diretamente ou pelo alias c nas telas de atendimento.
export function buscaCliente(termo: string, restrito: boolean, alias: '' | 'c.' = 'c.') {
  const texto = termo.trim();
  const like = '%' + (alias ? texto : texto.toLowerCase()).replace(/[!%_]/g, '!$&') + '%';
  const campos = [alias ? 'c.nome' : 'LOWER(nome)'];
  if (!restrito) {
    campos.push(alias + 'cpf', alias + 'telefone');
    if (!alias) campos.push('email');
  }
  // D1 limita cada padrão LIKE ou GLOB a 50 bytes, incluindo os curingas.
  const curto = new TextEncoder().encode(like).length <= 50;
  const partes = campos.map(campo => curto
    ? `${campo} LIKE ? ESCAPE '!'`
    : `instr(LOWER(${campo}), ?) > 0`);
  const params = campos.map(() => curto ? like : texto.toLowerCase());

  // Remover acentos do campo em grupos pequenos evita padrões expansivos
  // e expressões profundas. Só as letras relevantes à consulta precisam de conversão.
  const nome = texto.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const acentos = { a: 'áàâãä', e: 'éêèë', i: 'íìîï', o: 'óôõòö', u: 'úùûü', c: 'ç', n: 'ñ' };
  let origem = '';
  let coluna = `LOWER(${alias}nome)`;
  for (const [letra, variantes] of Object.entries(acentos)) {
    if (!nome.includes(letra)) continue;
    for (const variante of variantes + variantes.toUpperCase()) {
      coluna = `replace(${coluna}, '${variante}', '${letra}')`;
    }
    origem = ` FROM (SELECT ${coluna} AS normalizado${origem})`;
    coluna = 'normalizado';
  }
  if (origem) {
    // Um trecho que não sofre substituições é condição necessária para o
    // nome normalizado. Evita dezenas de replace() em nomes incompatíveis.
    const fixo = nome.match(/[bdfghjklmpqrstvwxyz0-9]+/g)?.sort((a,b) => b.length - a.length)[0];
    const guarda = fixo ? `instr(LOWER(${alias}nome), ?) > 0 AND ` : '';
    if (fixo) params.push(fixo);
    partes.push(`(${guarda}(SELECT instr(normalizado, ?)${origem}) > 0)`);
    params.push(nome);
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
