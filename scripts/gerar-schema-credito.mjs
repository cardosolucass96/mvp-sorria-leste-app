// Workers não leem os arquivos SQL do repositório durante a requisição.
import { readFileSync, writeFileSync } from 'node:fs';
const sql = readFileSync('lib/migrations/financeiro/0001_creditos_rastreaveis.sql', 'utf8');
const comandos = sql.replace(/^--.*$/gm, '').split(/;\s*(?=CREATE |INSERT OR IGNORE |$)/).map(x => x.trim()).filter(Boolean);
writeFileSync('modules/financeiro/server/schema-credito.json', JSON.stringify(comandos, null, 2) + '\n');
