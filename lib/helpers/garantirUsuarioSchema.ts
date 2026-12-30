import { execute, query } from '@/lib/db';

interface SQLiteColumn {
  name: string;
}

let schemaUsuariosGarantido = false;

export async function garantirSchemaUsuariosValorDiaria() {
  if (schemaUsuariosGarantido) return;

  const colunasUsuarios = await query<SQLiteColumn>('PRAGMA table_info(usuarios)');
  const temValorDiaria = colunasUsuarios.some((coluna) => coluna.name === 'valor_diaria');

  if (!temValorDiaria) {
    await execute('ALTER TABLE usuarios ADD COLUMN valor_diaria REAL NOT NULL DEFAULT 0');
    console.warn('[MIGRATION] Coluna usuarios.valor_diaria foi adicionada automaticamente.');
  }

  if (!colunasUsuarios.some(c => c.name === 'cro')) {
    try {
      await execute('ALTER TABLE usuarios ADD COLUMN cro TEXT');
    } catch (err) {
      if (!/duplicate column name: cro/i.test(String(err))) throw err;
    }
  }
  if (!colunasUsuarios.some(c => c.name === 'cro_dispensado')) {
    try {
      await execute('ALTER TABLE usuarios ADD COLUMN cro_dispensado INTEGER NOT NULL DEFAULT 0 CHECK(cro_dispensado IN (0,1))');
    } catch (err) {
      if (!/duplicate column name: cro_dispensado/i.test(String(err))) throw err;
    }
  }
  schemaUsuariosGarantido = true;
}
