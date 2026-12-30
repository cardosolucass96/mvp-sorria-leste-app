'use client';
import { nomePessoa } from '@/lib/utils/nomePessoa';

import { exigeCro, normalizarCro, avisoCro } from '@/lib/cro';
import { createContext, useContext, useState, useEffect, ReactNode } from 'react';
import { Usuario, UserRole } from '@/lib/types';

export type ViewMode = 'admin' | 'dentista';

interface UsuarioComUnidades extends Usuario {
  unidade_ids: number[];
  unidade_atual: number;
  roles?: UserRole[];
}

interface AuthContextType {
  user: UsuarioComUnidades | null;
  isLoading: boolean;
  login: (email: string, senha: string) => Promise<{ success: boolean; error?: string }>;
  devQuickLogin: (role: UserRole) => Promise<{ success: boolean; error?: string }>;
  logout: () => void;
  hasRole: (roles: UserRole | UserRole[]) => boolean;
  viewMode: ViewMode;
  toggleViewMode: () => void;
  effectiveRole: UserRole | null;
  isAdmin: boolean;
  // Unidades
  currentUnidade: number | null;
  availableUnidades: number[];
  unidadeNomes: Record<number, string>;
  switchUnit: (unidadeId: number) => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

const STORAGE_KEY = 'sorria-leste-user';
const VIEW_MODE_KEY = 'sorria-leste-view-mode';
const UNIT_KEY = 'sorria-leste-unidade';
const UNIT_NOMES_KEY = 'sorria-leste-unidade-nomes';

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<UsuarioComUnidades | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [viewMode, setViewMode] = useState<ViewMode>('admin');
  const [currentUnidade, setCurrentUnidade] = useState<number | null>(null);
  const [unidadeNomes, setUnidadeNomes] = useState<Record<number, string>>({});

  // Buscar nomes das unidades
  const fetchUnidadeNomes = async () => {
    try {
      const storedNomes = localStorage.getItem(UNIT_NOMES_KEY);
      if (storedNomes) {
        setUnidadeNomes(JSON.parse(storedNomes));
      }
      const res = await fetch('/api/unidades');
      if (res.ok) {
        const unidades: { id: number; nome: string }[] = await res.json();
        const nomes: Record<number, string> = {};
        unidades.forEach(u => { nomes[u.id] = u.nome; });
        setUnidadeNomes(nomes);
        localStorage.setItem(UNIT_NOMES_KEY, JSON.stringify(nomes));
      }
    } catch { /* silent */ }
  };

  // Carregar usuário e viewMode do localStorage ao iniciar
  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      const stored = localStorage.getItem(STORAGE_KEY);
      if (stored) {
        try {
          const parsed = JSON.parse(stored);
          setUser(parsed);
          // Restaurar unidade do localStorage ou do user
          const storedUnit = localStorage.getItem(UNIT_KEY);
          if (storedUnit) {
            setCurrentUnidade(parseInt(storedUnit));
          } else if (parsed.unidade_atual) {
            setCurrentUnidade(parsed.unidade_atual);
          }
          if (parsed.cro_dispensado===1 || !exigeCro(parsed.roles?.length ? parsed.roles : [parsed.role]) || normalizarCro(parsed.cro)) void fetchUnidadeNomes();
        } catch {
          localStorage.removeItem(STORAGE_KEY);
        }
      }
      const storedViewMode = localStorage.getItem(VIEW_MODE_KEY);
      if (storedViewMode === 'dentista') {
        setViewMode('dentista');
      }
      setIsLoading(false);
    });

    return () => window.cancelAnimationFrame(frame);
  }, []);

  // Escutar evento global de sessão expirada (401 em qualquer API)
  useEffect(() => {
    const handleExpired = () => {
      setUser(null);
      setViewMode('admin');
      setCurrentUnidade(null);
      localStorage.removeItem(STORAGE_KEY);
      localStorage.removeItem(VIEW_MODE_KEY);
      localStorage.removeItem(UNIT_KEY);
      document.cookie = 'auth-token=; path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT';
    };
    window.addEventListener('auth:expired', handleExpired);
    return () => window.removeEventListener('auth:expired', handleExpired);
  }, []);

  const aplicarUsuarioAutenticado = (usuario: UsuarioComUnidades) => {
    setUser(usuario);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(usuario));

    const unidadeInicial = usuario.unidade_atual || usuario.unidade_ids?.[0] || 1;
    setCurrentUnidade(unidadeInicial);
    localStorage.setItem(UNIT_KEY, String(unidadeInicial));
    if (usuario.cro_dispensado===1 || !exigeCro(usuario.roles?.length ? usuario.roles : [usuario.role]) || normalizarCro(usuario.cro)) void fetchUnidadeNomes();

    if (usuario.role === 'admin') {
      setViewMode('admin');
      localStorage.setItem(VIEW_MODE_KEY, 'admin');
    }
  };

  // Login: autentica usuário com email e senha
  const login = async (email: string, senha: string): Promise<{ success: boolean; error?: string }> => {
    try {
      const response = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, senha }),
      });

      const data = await response.json();

      if (!response.ok) {
        return { success: false, error: data.error || 'Erro ao fazer login' };
      }

      aplicarUsuarioAutenticado(data.user);
      return { success: true };
    } catch {
      return { success: false, error: 'Erro de conexão' };
    }
  };

  const devQuickLogin = async (role: UserRole): Promise<{ success: boolean; error?: string }> => {
    if (process.env.NODE_ENV !== 'development') {
      return { success: false, error: 'Acesso rápido disponível apenas em desenvolvimento' };
    }

    try {
      const response = await fetch('/api/auth/dev-login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role }),
      });

      const data = await response.json();

      if (!response.ok) {
        return { success: false, error: data.error || 'Erro ao fazer login rápido' };
      }

      aplicarUsuarioAutenticado(data.user);
      return { success: true };
    } catch {
      return { success: false, error: 'Erro de conexão' };
    }
  };

  // Logout: limpa usuário, viewMode, unidade e cookie
  const logout = () => {
    setUser(null);
    setViewMode('admin');
    setCurrentUnidade(null);
    localStorage.removeItem(STORAGE_KEY);
    localStorage.removeItem(VIEW_MODE_KEY);
    localStorage.removeItem(UNIT_KEY);
    // Expirar o cookie auth-token no browser
    document.cookie = 'auth-token=; path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT';
  };

  // O usuário real é admin?
  const isAdmin = user?.role === 'admin';

  // Alterna entre visão admin e dentista (apenas para admins)
  const toggleViewMode = () => {
    if (!isAdmin) return;
    const newMode = viewMode === 'admin' ? 'dentista' : 'admin';
    setViewMode(newMode);
    localStorage.setItem(VIEW_MODE_KEY, newMode);
  };

  // Role efetivo baseado no viewMode
  // Admin em modo dentista → age como avaliador+executor
  const effectiveRole: UserRole | null = (() => {
    if (!user) return null;
    if (user.role === 'admin' && viewMode === 'dentista') {
      return 'executor'; // base role, mas hasRole tratará avaliador+executor
    }
    return user.role;
  })();

  // Unidades disponíveis para o usuário
  const availableUnidades = user?.unidade_ids || [];

  // Troca unidade ativa
  const switchUnit = (unidadeId: number) => {
    if (!user) return;
    // Admin pode acessar qualquer unidade
    if (user.role !== 'admin' && !user.unidade_ids.includes(unidadeId)) return;
    setCurrentUnidade(unidadeId);
    localStorage.setItem(UNIT_KEY, String(unidadeId));
  };

  // Verifica se usuário tem determinado role (respeita viewMode)
  const hasRole = (roles: UserRole | UserRole[]): boolean => {
    if (!user) return false;
    const roleArray = Array.isArray(roles) ? roles : [roles];
    const userRoles: UserRole[] = (user.roles && user.roles.length > 0)
      ? user.roles
      : [user.role];

    // Admin em modo dentista: simula avaliador + executor + ortodontista
    if (userRoles.includes('admin') && viewMode === 'dentista') {
      return roleArray.some(r => ['avaliador', 'executor', 'ortodontista'].includes(r));
    }

    return roleArray.some(r => userRoles.includes(r));
  };

  return (
    <AuthContext.Provider value={{
      user, isLoading, login, devQuickLogin, logout, hasRole,
      viewMode, toggleViewMode, effectiveRole, isAdmin,
      currentUnidade, availableUnidades, unidadeNomes, switchUnit
    }}>
      {user && user.cro_dispensado!==1 && exigeCro(user.roles?.length ? user.roles : [user.role]) && !normalizarCro(user.cro) ?
        <CompletarCro key={user.id} usuario={user} sair={logout} concluir={cro=>{
          const atualizado = {...user,cro,cro_dispensado:cro===null?1:0};
          localStorage.setItem(STORAGE_KEY,JSON.stringify(atualizado));
          setUser(atualizado);
          void fetchUnidadeNomes();
          if (window.location.pathname==='/login') window.location.replace('/');
        }}/> : children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth deve ser usado dentro de um AuthProvider');
  }
  return context;
}


function CompletarCro({usuario,sair,concluir}:{usuario:Usuario;sair:()=>void;concluir:(cro:string|null)=>void}) {
  const [valor,setValor]=useState('');
  const [erro,setErro]=useState('');
  const [ocupado,setOcupado]=useState(true);
  async function verificar(cro?:string, signal?:AbortSignal) {
    setOcupado(true);
    setErro('');
    try {
      const res=await fetch('/api/auth/cro',{method:cro?'PUT':'GET',signal,cache:'no-store',
        headers:{'Content-Type':'application/json'},body:cro?JSON.stringify({cro,usuario_id:usuario.id}):undefined});
      if(signal?.aborted) return;
      if(res.status===401){sair();return;}
      const dados=await res.json();
      if(signal?.aborted) return;
      if(!res.ok || dados.id!==usuario.id) throw new Error(dados.error || 'Entre novamente para confirmar o cadastro.');
      if(dados.cro) concluir(dados.cro);
      else if(dados.dispensado===true) concluir(null);
      else if(cro) setErro('Não foi possível confirmar o CRO. Consulte a administração.');
    } catch(e) {
      if(!signal?.aborted) setErro(e instanceof Error?e.message:'Falha ao consultar o cadastro.');
    } finally { if(!signal?.aborted) setOcupado(false); }
  }
  useEffect(()=>{
    const ctrl=new AbortController();
    void verificar(undefined,ctrl.signal);
    return ()=>ctrl.abort();
    // Uma verificação por sessão do usuário.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[]);
  return <main className="grid min-h-screen place-items-center bg-background p-5">
    <form className="w-full max-w-md space-y-5 rounded-2xl border border-border bg-card p-6 shadow-sm" onSubmit={e=>{
      e.preventDefault();
      if(ocupado)return;
      const cro=normalizarCro(valor);
      if(!cro){setErro(avisoCro);return;}
      void verificar(cro);
    }}>
      <h1 className="text-xl font-semibold">Complete seu cadastro</h1>
      <p>{nomePessoa(usuario.nome)}, informe seu CRO para continuar usando a Sorria Leste.</p>
      <label className="block font-medium">CRO (estado e número)
        <input className="field-control mt-2 w-full" placeholder="CE 12345" required value={valor}
          disabled={ocupado} onChange={e=>setValor(e.target.value.toUpperCase())}/>
      </label>
      <p className="text-sm text-muted-foreground">Confira o registro antes de salvar. Ele será usado nos termos dos pacientes.</p>
      {erro && <p role="alert" className="text-red-600">{erro}</p>}
      <div className="flex items-center justify-between">
        <button type="button" onClick={sair}>Sair</button>
        <button type="submit" className="rounded-lg bg-primary px-4 py-2 text-primary-foreground" disabled={ocupado}>
          {ocupado?'Verificando…':'Salvar e continuar'}
        </button>
      </div>
    </form>
  </main>;
}
