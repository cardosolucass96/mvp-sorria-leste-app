import { createSqliteDb } from '../helpers/sqlite-db.cjs';
import { __setMockDb, __resetMocks } from '../../__mocks__/opennextjs-cloudflare';
import { callRoute, createRouteContext } from '../helpers/api-test-helper';
import { PATCH } from '@/app/api/usuarios/[id]/route';
import { GET } from '@/app/api/auth/cro/route';
import { generateToken } from '@/lib/auth/jwt';

let mockAdmin=true;
jest.mock('@/lib/auth/jwt',()=>({
  extractToken:()=> 'teste',
  verifyToken:async()=>({sub:mockAdmin?1:2,role:mockAdmin?'admin':'avaliador',exp:2000000000}),
  generateToken:jest.fn().mockResolvedValue('teste'),
}));

test('somente administrador pode dispensar o acesso individual, sem alterar o CRO nem outra conta',async()=>{
  const db=createSqliteDb();
  __setMockDb(db.binding);
  try {
    db.sqlite.exec(`INSERT INTO usuarios(id,nome,email,role) VALUES(1,'Adm','a@test.local','admin'),
      (2,'A','b@test.local','avaliador'),(3,'B','c@test.local','executor')`);
    const alterar=(dispensar:boolean,id=2)=>callRoute(PATCH,'/api/usuarios/'+id,{
      method:'PATCH',body:{dispensar,nome:'A',email:'b@test.local'}
    },createRouteContext({id:String(id)}));
    mockAdmin=false;
    expect((await alterar(true)).status).toBe(403);
    mockAdmin=true;
    expect((await alterar(true,3)).status).toBe(409);
    expect((await alterar(true)).status).toBe(200);
    expect(db.sqlite.prepare('SELECT id,cro FROM usuarios WHERE cro_dispensado=1').all()).toEqual([{id:2,cro:null}]);
    mockAdmin=false;
    expect((await callRoute(GET,'/api/auth/cro',{})).data).toEqual({id:2,cro:null,dispensado:true});
    expect(generateToken).toHaveBeenCalledWith(expect.objectContaining({id:2,cro_confirmado:false,cro_dispensado:true}));
    mockAdmin=true;
    expect((await alterar(false)).status).toBe(200);
    expect(db.sqlite.prepare('SELECT id FROM usuarios WHERE cro_dispensado=1').all()).toEqual([]);
  } finally {__resetMocks();db.sqlite.close();}
});
