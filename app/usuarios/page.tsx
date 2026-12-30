'use client';
import { nomePessoa } from '@/lib/utils/nomePessoa';

import {exigeCro, normalizarCro, avisoCro} from '@/lib/cro';
import { useAuth } from '@/contexts/AuthContext';
import { useState, useEffect } from 'react';
import { Usuario, UserRole, Unidade } from '@/lib/types';
import { Users, Building2, Shield } from 'lucide-react';
import { PageHeader, Card, Button, Input, Badge, Alert, LoadingState, Table, ConfirmDialog } from '@/components/ui';
import type { TableColumn } from '@/components/ui/Table';
import { ROLE_LABELS_DESCRITIVOS, ROLE_LABELS, ALL_ROLES } from '@/lib/constants/roles';
import usePageTitle from '@/lib/utils/usePageTitle';
import { formatarMoeda } from '@/lib/utils/formatters';
import { apiFetch } from '@/lib/utils/apiFetch';

interface UsuarioComUnidades extends Usuario {
  unidade_ids?: number[];
  roles?: UserRole[];
}

interface UsuarioFormData {
  cro: string;
  nome: string;
  email: string;
  roles: UserRole[];
  role_primaria: UserRole;
  valor_diaria: number;
  unidade_ids: number[];
}

const initialFormData: UsuarioFormData = {
  cro: '',
  nome: '',
  email: '',
  roles: ['atendente'],
  role_primaria: 'atendente',
  valor_diaria: 0,
  unidade_ids: [1],
};

export default function UsuariosPage() {
  usePageTitle('Usuários');
  const { hasRole } = useAuth();
  const [usuarios, setUsuarios] = useState<UsuarioComUnidades[]>([]);
  const [unidades, setUnidades] = useState<Unidade[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [formData, setFormData] = useState<UsuarioFormData>(initialFormData);
  const [filtroStatus, setFiltroStatus] = useState<'ativos' | 'inativos' | 'todos'>('ativos');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [confirmDialog, setConfirmDialog] = useState<{
    isOpen: boolean;
    title: string;
    message: string;
    onConfirm: () => void | Promise<void>;
    type?: 'danger' | 'warning' | 'info';
    confirmLabel?: string;
  }>({ isOpen: false, title: '', message: '', onConfirm: () => {} });

  const openConfirm = (config: Omit<typeof confirmDialog, 'isOpen'>) => {
    setConfirmDialog({ ...config, isOpen: true });
  };

  const getDefaultUnidadeIds = (ids?: number[]) => {
    const validIds = Array.isArray(ids)
      ? Array.from(new Set(ids.filter((id) => unidades.some((unidade) => unidade.id === id))))
      : [];

    if (validIds.length > 0) {
      return validIds;
    }

    if (unidades.length > 0) {
      return [unidades[0].id];
    }

    return [];
  };

  const buildFormData = (usuario?: UsuarioComUnidades): UsuarioFormData => {
    if (!usuario) {
      return {
        ...initialFormData,
        unidade_ids: getDefaultUnidadeIds(),
      };
    }

    const userRoles: UserRole[] = usuario.roles && usuario.roles.length > 0 ? usuario.roles : [usuario.role];
    const primaria: UserRole = userRoles.includes(usuario.role) ? usuario.role : userRoles[0];

    return {
      cro: usuario.cro ?? '',
      nome: nomePessoa(usuario.nome),
      email: usuario.email,
      roles: userRoles,
      role_primaria: primaria,
      valor_diaria: typeof usuario.valor_diaria === 'number' ? usuario.valor_diaria : 0,
      unidade_ids: getDefaultUnidadeIds(usuario.unidade_ids),
    };
  };

  // Carregar usuários e unidades
  const loadUsuarios = async () => {
    try {
      const [resUsuarios, resUnidades] = await Promise.all([
        apiFetch('/api/usuarios'),
        apiFetch('/api/unidades'),
      ]);

      if (!resUsuarios.ok) {
        const data = await resUsuarios.json().catch(() => null);
        throw new Error(data?.error || 'Erro ao carregar usuários');
      }

      const dataUsuarios = await resUsuarios.json();
      setUsuarios(Array.isArray(dataUsuarios) ? dataUsuarios : []);

      if (resUnidades.ok) {
        const dataUnidades = await resUnidades.json();
        setUnidades(Array.isArray(dataUnidades) ? dataUnidades : []);
      } else {
        setUnidades([]);
        const data = await resUnidades.json().catch(() => null);
        setError(data?.error || 'Não foi possível carregar as unidades. Faça login novamente e tente de novo.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao carregar usuários');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadUsuarios();
  }, []);

  // Limpar mensagens após 3 segundos
  useEffect(() => {
    if (error || success) {
      const timer = setTimeout(() => {
        setError('');
        setSuccess('');
      }, 3000);
      return () => clearTimeout(timer);
    }
  }, [error, success]);

  // Abrir formulário para novo usuário
  const handleNew = () => {
    if (unidades.length === 0) {
      setError('Não foi possível carregar as unidades para este cadastro.');
      return;
    }

    setFormData(buildFormData());
    setEditingId(null);
    setShowForm(true);
    setError('');
  };

  // Abrir formulário para editar
  const handleEdit = async (usuario: UsuarioComUnidades) => {
    if (unidades.length === 0) {
      setError('Não foi possível carregar as unidades para este cadastro.');
      return;
    }

    try {
      const response = await apiFetch(`/api/usuarios/${usuario.id}`);

      if (!response.ok) {
        const data = await response.json().catch(() => null);
        setError(data?.error || 'Erro ao carregar dados do usuário');
        return;
      }

      const usuarioCompleto: UsuarioComUnidades = await response.json();
      setFormData(buildFormData(usuarioCompleto));
      setEditingId(usuario.id);
      setShowForm(true);
      setError('');
    } catch {
      setError('Erro ao carregar dados do usuário');
    }
  };

  // Cancelar formulário
  const handleCancel = () => {
    setShowForm(false);
    setEditingId(null);
    setFormData(buildFormData());
    setError('');
  };

  const dispensaAtiva = editingId !== null && usuarios.some(u=>u.id===editingId && u.cro_dispensado===1);
  const pedirCro = exigeCro(formData.roles) && !dispensaAtiva;
  const alterarDispensa = (u: UsuarioComUnidades) => {
    const dispensar = u.cro_dispensado !== 1;
    openConfirm({
      title: dispensar ? 'Dispensar CRO no acesso' : 'Voltar a exigir CRO',
      message: dispensar
        ? `Dispensar o pedido de CRO no acesso de ${nomePessoa(u.nome)}? Os termos que exigem CRO continuam exigindo um registro válido.`
        : `Voltar a pedir o CRO de ${nomePessoa(u.nome)} no próximo login?`,
      confirmLabel: dispensar ? 'Dispensar no acesso' : 'Exigir novamente',
      type: 'warning',
      onConfirm: async () => {
        setConfirmDialog(prev=>({...prev,isOpen:false}));
        try {
          const res=await apiFetch(`/api/usuarios/${u.id}`,{
            method:'PATCH',headers:{'Content-Type':'application/json'},
            body:JSON.stringify({dispensar,nome:u.nome,email:u.email})
          });
          if (!res.ok) throw new Error((await res.json()).error);
          setSuccess('Exigência de CRO atualizada para '+nomePessoa(u.nome)+'.');
          await loadUsuarios();
        } catch(err) {
          setError(err instanceof Error ? err.message : 'Confira a situação do CRO.');
        }
      },
    });
  };

  // Salvar (criar ou atualizar)
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if ((pedirCro || formData.cro.trim()) && !normalizarCro(formData.cro)) {
      setError(avisoCro);
      return;
    }
    if (formData.roles.length === 0) {
      setError('Selecione ao menos uma role');
      return;
    }
    if (!formData.roles.includes(formData.role_primaria)) {
      setError('Role primária deve estar entre as selecionadas');
      return;
    }
    if (formData.unidade_ids.length === 0) {
      setError('Selecione ao menos uma unidade');
      return;
    }

    try {
      const url = editingId ? `/api/usuarios/${editingId}` : '/api/usuarios';
      const method = editingId ? 'PUT' : 'POST';

      const payload = {
        nome: formData.nome,
        cro: normalizarCro(formData.cro),
        email: formData.email,
        roles: formData.roles,
        role_primaria: formData.role_primaria,
        valor_diaria: formData.valor_diaria,
        unidade_ids: formData.unidade_ids,
      };

      const response = await apiFetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const data = await response.json();

      if (!response.ok) {
        setError(data.error || 'Erro ao salvar');
        return;
      }

      setSuccess(editingId ? 'Usuário atualizado!' : 'Usuário criado!');
      handleCancel();
      loadUsuarios();
    } catch {
      setError('Erro ao salvar usuário');
    }
  };

  // Desativar usuário
  const handleDelete = (id: number, nome: string) => {
    openConfirm({
      title: 'Desativar Usuário',
      message: `Deseja desativar o usuário "${nome}"?`,
      confirmLabel: 'Desativar',
      type: 'warning',
      onConfirm: async () => {
        setConfirmDialog(prev => ({ ...prev, isOpen: false }));
        try {
          const response = await apiFetch(`/api/usuarios/${id}`, {
            method: 'DELETE',
          });

          if (!response.ok) {
            const data = await response.json();
            setError(data.error || 'Erro ao desativar');
            return;
          }

          setSuccess('Usuário desativado!');
          loadUsuarios();
        } catch {
          setError('Erro ao desativar usuário');
        }
      },
    });
  };

  // Reativar usuário
  const handleReactivate = async (id: number) => {
    try {
      const response = await apiFetch(`/api/usuarios/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ativo: true }),
      });

      if (!response.ok) {
        const data = await response.json();
        setError(data.error || 'Erro ao reativar');
        return;
      }

      setSuccess('Usuário reativado!');
      loadUsuarios();
    } catch {
      setError('Erro ao reativar usuário');
    }
  };

  const getRoleBadgeColor = (role: UserRole): 'evaluation' | 'blue' | 'amber' | 'green' | 'purple' => {
    const map: Record<UserRole, 'evaluation' | 'blue' | 'amber' | 'green' | 'purple'> = {
      admin: 'evaluation',
      atendente: 'blue',
      avaliador: 'amber',
      executor: 'green',
      ortodontista: 'purple',
    };
    return map[role];
  };

  const toggleRole = (role: UserRole) => {
    setFormData(prev => {
      const has = prev.roles.includes(role);
      const newRoles = has ? prev.roles.filter(r => r !== role) : [...prev.roles, role];
      let primaria = prev.role_primaria;
      if (has && role === primaria) {
        primaria = newRoles[0] || 'atendente';
      }
      if (!has && newRoles.length === 1) {
        primaria = role;
      }
      return { ...prev, roles: newRoles, role_primaria: primaria };
    });
  };

  const usuariosFiltrados = usuarios.filter((u) => {
    if (filtroStatus === 'todos') return true;
    if (filtroStatus === 'ativos') return u.ativo;
    return !u.ativo;
  });

  if (isLoading) {
    return <LoadingState mode="spinner" text="Carregando..." />;
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Usuários"
        icon={<Users className="w-7 h-7" />}
        description="Gerenciar usuários do sistema"
        actions={
          <div className="flex items-center gap-2">
            <label htmlFor="filtro-status-usuarios" className="text-sm text-muted-foreground whitespace-nowrap">
              Status:
            </label>
            <select
              id="filtro-status-usuarios"
              value={filtroStatus}
              onChange={(e) => setFiltroStatus(e.target.value as 'ativos' | 'inativos' | 'todos')}
              className="px-3 py-2 border border-input rounded-lg text-sm bg-background focus:outline-none focus:ring-2 focus:ring-ring focus:border-transparent"
            >
              <option value="ativos">Ativos</option>
              <option value="inativos">Inativos</option>
              <option value="todos">Todos</option>
            </select>
            <Button onClick={handleNew}>+ Novo Usuário</Button>
          </div>
        }
      />

      {error && (
        <Alert type="error" dismissible onDismiss={() => setError('')}>{error}</Alert>
      )}
      {success && (
        <Alert type="success" dismissible onDismiss={() => setSuccess('')}>{success}</Alert>
      )}

      {/* Formulário */}
      {showForm && (
        <Card>
          <h2 className="text-lg font-semibold mb-4">
            {editingId ? 'Editar Usuário' : 'Novo Usuário'}
          </h2>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <Input
                label="Nome"
                name="nome"
                value={formData.nome}
                onChange={(v) => setFormData({ ...formData, nome: v })}
                required
              />
              <Input
                label="Email"
                name="email"
                type="email"
                value={formData.email}
                onChange={(v) => setFormData({ ...formData, email: v })}
                required
              />
              <Input label="CRO" name="cro" placeholder="CE 12345" required={pedirCro}
                hint={dispensaAtiva ? 'Dispensado no acesso. Informar um CRO válido encerra a dispensa.' : pedirCro ? 'Obrigatório para executores e avaliadores. Use UF e número.' : 'Sigla do estado e número do registro.'}
                value={formData.cro} onChange={cro=>setFormData(prev=>({...prev,cro:cro.toUpperCase()}))}/>
              <Input
                label="Valor de diária (R$)"
                name="valor_diaria"
                type="number"
                min={0}
                step={0.01}
                value={formData.valor_diaria}
                onChange={(v) => {
                  const value = Number(v.replace(',', '.'));
                  setFormData({ ...formData, valor_diaria: Number.isFinite(value) ? value : 0 });
                }}
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-foreground mb-2">
                <Shield className="w-4 h-4 inline mr-1" />
                Perfis (marque quantos quiser)
              </label>
              <div className="space-y-2">
                {ALL_ROLES.map(role => {
                  const checked = formData.roles.includes(role);
                  return (
                    <div key={role} className="flex items-center gap-3">
                      <label className="flex items-center gap-2 cursor-pointer flex-1">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleRole(role)}
                          className="w-4 h-4 rounded border-input text-primary focus:ring-primary/50"
                        />
                        <span className="text-sm text-foreground">{ROLE_LABELS_DESCRITIVOS[role]}</span>
                      </label>
                      {checked && (
                        <label className="flex items-center gap-1 cursor-pointer text-xs text-muted">
                          <input
                            type="radio"
                            name="role_primaria"
                            checked={formData.role_primaria === role}
                            onChange={() => setFormData({ ...formData, role_primaria: role })}
                            className="w-3.5 h-3.5 text-primary focus:ring-primary/50"
                          />
                          Primária
                        </label>
                      )}
                    </div>
                  );
                })}
              </div>
              {formData.roles.length === 0 && (
                <p className="text-xs text-error-600 mt-1">Selecione ao menos um perfil</p>
              )}
            </div>
            {unidades.length > 0 && (
              <div>
                <label className="block text-sm font-medium text-foreground mb-2">
                  <Building2 className="w-4 h-4 inline mr-1" />
                  Unidades
                </label>
                <div className="flex flex-wrap gap-3">
                  {unidades.map(u => (
                    <label key={u.id} className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={formData.unidade_ids.includes(u.id)}
                        onChange={(e) => {
                          const ids = e.target.checked
                            ? [...formData.unidade_ids, u.id]
                            : formData.unidade_ids.filter(id => id !== u.id);
                          setFormData({ ...formData, unidade_ids: ids.length > 0 ? ids : [u.id] });
                        }}
                        className="w-4 h-4 rounded border-input text-primary focus:ring-primary/50"
                      />
                      <span className="text-sm text-foreground">{u.nome}</span>
                    </label>
                  ))}
                </div>
                {formData.unidade_ids.length === 0 && (
                  <p className="text-xs text-error-600 mt-1">Selecione ao menos uma unidade</p>
                )}
              </div>
            )}
            <div className="flex gap-2">
              <Button type="submit">Salvar</Button>
              <Button type="button" variant="secondary" onClick={handleCancel}>Cancelar</Button>
            </div>
          </form>
        </Card>
      )}

      {/* Tabela de Usuários */}
      <ConfirmDialog
        isOpen={confirmDialog.isOpen}
        onClose={() => setConfirmDialog(prev => ({ ...prev, isOpen: false }))}
        onConfirm={confirmDialog.onConfirm}
        title={confirmDialog.title}
        message={confirmDialog.message}
        confirmLabel={confirmDialog.confirmLabel}
        type={confirmDialog.type}
      />

      <Table<UsuarioComUnidades>
        columns={[
          {
            key: 'nome',
            label: 'Nome',
            render: (u) => <div><span className="font-medium text-foreground">{nomePessoa(u.nome)}</span>
              {u.cro ? <p className="text-sm text-muted-foreground">CRO {u.cro}</p> :
                exigeCro(u.roles?.length ? u.roles : [u.role]) && <div className="text-sm">
                  <p>{u.cro_dispensado===1 ? 'CRO dispensado no acesso' : 'CRO pendente'}</p>
                  {!!u.ativo && hasRole('admin') && <button type="button" className="text-primary underline"
                    aria-label={(u.cro_dispensado===1?'Voltar a exigir CRO de ':'Dispensar CRO no acesso de ')+nomePessoa(u.nome)}
                    onClick={()=>alterarDispensa(u)}>
                    {u.cro_dispensado===1?'Voltar a exigir CRO':'Dispensar no acesso'}
                  </button>}
                </div>}</div>,
          },
          {
            key: 'email',
            label: 'Email',
            render: (u) => <span className="text-muted-foreground">{u.email}</span>,
          },
          {
            key: 'valor_diaria',
            label: 'Valor diária',
            render: (u) => <span>{formatarMoeda(typeof u.valor_diaria === 'number' ? u.valor_diaria : 0)}</span>,
          },
          {
            key: 'role',
            label: 'Perfis',
            render: (u) => {
              const rolesList: UserRole[] = u.roles && u.roles.length > 0 ? u.roles : [u.role];
              return (
                <div className="flex flex-wrap gap-1">
                  {rolesList.map(r => (
                    <Badge
                      key={r}
                      color={getRoleBadgeColor(r)}
                      className={r === u.role ? 'ring-1 ring-offset-0' : ''}
                    >
                      {ROLE_LABELS[r]}
                      {r === u.role && ' ★'}
                    </Badge>
                  ))}
                </div>
              );
            },
          },
          {
            key: 'unidades',
            label: 'Unidades',
            render: (u) => (
              <div className="flex flex-wrap gap-1">
                {(u.unidade_ids || []).map(uid => {
                  const unidade = unidades.find(un => un.id === uid);
                  return (
                    <Badge key={uid} color="blue">
                      {unidade?.nome || `Unidade ${uid}`}
                    </Badge>
                  );
                })}
                {(!u.unidade_ids || u.unidade_ids.length === 0) && (
                  <span className="text-muted text-sm">—</span>
                )}
              </div>
            ),
          },
          {
            key: 'status',
            label: 'Status',
            render: (u) => (
              <Badge color={u.ativo ? 'green' : 'red'}>
                {u.ativo ? 'Ativo' : 'Inativo'}
              </Badge>
            ),
          },
          {
            key: 'acoes',
            label: 'Ações',
            align: 'right',
            render: (u) => (
              <div className="space-x-2">
                <Button variant="ghost" size="sm" onClick={() => handleEdit(u)} className="text-info-600 hover:text-info-800">
                  Editar
                </Button>
                {u.ativo ? (
                  <Button variant="ghost" size="sm" onClick={() => handleDelete(u.id, nomePessoa(u.nome))} className="text-error-600 hover:text-error-800">
                    Desativar
                  </Button>
                ) : (
                  <Button variant="ghost" size="sm" onClick={() => handleReactivate(u.id)} className="text-success-600 hover:text-success-800">
                    Reativar
                  </Button>
                )}
              </div>
            ),
          },
        ] as TableColumn<UsuarioComUnidades>[]}
        data={usuariosFiltrados}
        keyExtractor={(u) => u.id}
        emptyMessage={
          filtroStatus === 'todos'
            ? 'Nenhum usuário cadastrado'
            : filtroStatus === 'ativos'
              ? 'Nenhum usuário ativo encontrado'
              : 'Nenhum usuário inativo encontrado'
        }
        caption="Usuários do sistema"
      />
    </div>
  );
}
