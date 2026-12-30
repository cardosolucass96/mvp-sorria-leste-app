import { nomePessoa } from '@/lib/utils/nomePessoa';
import { calculateAgeFromDateOnly } from '@/lib/time';
import { validarCPF } from '@/lib/utils/validators';

export type ResponsavelTermo = { nome: string; cpf: string; relacao: string };

export function idadeNoTermo(nascimento?: string | null, hoje = new Date()) {
  if (!nascimento || !/^\d{4}-\d{2}-\d{2}$/.test(nascimento)) return null;
  const data = new Date(nascimento + 'T00:00:00Z');
  if (!Number.isFinite(data.getTime()) || data.toISOString().slice(0,10) !== nascimento) return null;
  return calculateAgeFromDateOnly(nascimento, hoje);
}

export function lerResponsavel(valor: unknown): ResponsavelTermo {
  const dados = valor && typeof valor === 'object' ? valor as Record<string, unknown> : {};
  const texto = (v:unknown) => typeof v === 'string' ? v.trim().replace(/\s+/g,' ') : '';
  return { nome:nomePessoa(texto(dados.nome)), cpf:texto(dados.cpf).replace(/[.\s-]/g,''), relacao:texto(dados.relacao) };
}

export function erroResponsavel(idade: number | null, dados: ResponsavelTermo, cpfPaciente?: string | null) {
  if (idade === null) return 'Confira a data de nascimento no cadastro antes de gerar o termo.';
  if (idade >= 18) return '';
  if (!/\p{L}/u.test(dados.nome) || dados.nome.length > 160) return 'Informe o nome do responsável legal.';
  if (!/^\d{11}$/.test(dados.cpf) || !validarCPF(dados.cpf)) return 'Informe um CPF válido do responsável legal.';
  if (dados.cpf === cpfPaciente?.replace(/\D/g,'')) return 'O CPF do responsável deve ser diferente do CPF do paciente.';
  if (!/\p{L}/u.test(dados.relacao) || dados.relacao.length > 80) return 'Informe a relação do responsável com o paciente.';
  return '';
}
