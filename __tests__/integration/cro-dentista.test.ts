import { NextRequest } from 'next/server';
import {createSqliteDb} from '../helpers/sqlite-db.cjs';
import {__setMockDb, __resetMocks} from '../../__mocks__/opennextjs-cloudflare';
import {callRoute,createRouteContext} from '../helpers/api-test-helper';
import {generateToken,verifyToken} from '@/lib/auth/jwt';
import {middleware} from '@/middleware';
import {GET,PUT} from '@/app/api/auth/cro/route';
import {PUT as editar} from '@/app/api/usuarios/[id]/route';
import {POST as criar} from '@/app/api/usuarios/route';
import {dentistasTermo} from '@/lib/helpers/dentistasTermo';
import {normalizarCro} from '@/lib/cro';

let db:ReturnType<typeof createSqliteDb>;
const conta={id:2,role:'atendente',roles:['atendente','avaliador'],nome:'Teste',email:'a@test.local',unidade_atual:1,unidade_ids:[1]};
beforeEach(()=>{
  db=createSqliteDb();__setMockDb(db.binding);
  db.sqlite.exec(`
    INSERT INTO unidades(id,nome) VALUES(1,'A'),(2,'B');
    INSERT INTO usuarios(id,nome,email,role) VALUES(1,'Adm','admin@test.local','admin'),(2,'Teste','a@test.local','atendente'),(3,'Outro','b@test.local','executor');
    INSERT INTO usuario_roles(usuario_id,role) VALUES(2,'atendente'),(2,'avaliador');
    INSERT INTO usuario_unidades(usuario_id,unidade_id) VALUES(1,1),(2,1),(3,2);
  `);
});
afterEach(()=>{__resetMocks();db.sqlite.close();});

test('bloqueia a sessão antiga e libera somente após preencher o próprio registro',async()=>{
  const token=await generateToken(conta);
  const headers={Authorization:'Bearer '+token};
  const proxy=(jwt:string,path='/api/clientes')=>middleware(new NextRequest('https://teste.local'+path,{headers:{Authorization:'Bearer '+jwt}}));
  expect((await proxy(token)).status).toBe(403);
  expect((await proxy(token,'/api/auth/cro')).status).toBe(200);
  expect((await callRoute(GET,'/api/auth/cro',{headers})).data).toMatchObject({cro:null});
  const salvar=(cro:string)=>callRoute(PUT,'/api/auth/cro',{headers,method:'PUT',body:{cro,id:3}});
  for(const valor of ['','XX 123','CE 0','12345','CE 7A'])expect((await salvar(valor)).status).toBe(400);
  const salvo=await salvar('cro-ce 12345');
  expect(salvo.data).toEqual({id:2,cro:'CE 12345'});
  const novo=salvo.headers.get('set-cookie')!.split(';')[0].split('=')[1];
  expect((await verifyToken(novo))!.exp).toBe((await verifyToken(token))!.exp);
  expect((await proxy(novo)).status).toBe(200);
  expect((await salvar('SP 888')).data).toEqual({id:2,cro:'CE 12345'});
  expect(await dentistasTermo(1)).toEqual([{id:2,nome:'Teste',cro:'CE 12345'}]);
  expect(await dentistasTermo(1,3)).toEqual([]);
  expect(await dentistasTermo(2,3)).toMatchObject([{cro:null}]);
  db.sqlite.exec('UPDATE usuarios SET ativo=0 WHERE id=2');
  expect(await dentistasTermo(1)).toEqual([]);
});

test('valida cadastro e edição com função clínica secundária',async()=>{
  const headers={Authorization:'Bearer '+await generateToken({...conta,id:1,role:'admin',roles:['admin']})};
  const update=(body:Record<string,unknown>)=>callRoute(editar,'/api/usuarios/2',{method:'PUT',headers,body},createRouteContext({id:'2'}));
  expect((await update({nome:'Novo'})).status).toBe(400);
  expect((await update({cro:'ce-100'})).status).toBe(200);
  expect((await update({cro:null})).status).toBe(400);
  expect(await dentistasTermo(1,2)).toMatchObject([{cro:'CE 100'}]);
  const novo=(cro?:string)=>callRoute(criar,'/api/usuarios',{method:'POST',headers,body:{nome:'Nova',email:'nova@test.local',roles:['atendente','executor'],cro}});
  expect((await novo()).status).toBe(400);
  expect((await novo('RJ 123')).status).toBe(201);
  expect(normalizarCro('ce0012')).toBe('CE 0012');
});

test('dispensa assinada libera apenas o acesso da conta e mantém o CRO ausente nos termos',async()=>{
  db.sqlite.exec('UPDATE usuarios SET cro_dispensado=1 WHERE id=2');
  const token=await generateToken(conta);
  const result=await callRoute(GET,'/api/auth/cro',{headers:{Authorization:'Bearer '+token}});
  expect(result.data).toEqual({id:2,cro:null,dispensado:true});
  const novo=result.headers.get('set-cookie')!.split(';')[0].split('=')[1];
  const acesso=(jwt:string)=>middleware(new NextRequest('https://teste.local/api/clientes',{headers:{Authorization:'Bearer '+jwt}}));
  expect((await acesso(novo)).status).toBe(200);
  expect((await acesso(token)).status).toBe(403);
  expect((await verifyToken(novo))?.cro_confirmado).toBeFalsy();
  expect(await dentistasTermo(1,2)).toEqual([{id:2,nome:'Teste',cro:null}]);
});
