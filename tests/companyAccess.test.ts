/**
 * Spec 005 — US1: só o SUPER-ADMIN gerencia empresas; ADMIN e USER veem só a própria
 * (contracts/api.md A.1, data-model.md §Empresa).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { FastifyInstance } from 'fastify'
import sequelize from './helpers/registerAllModels.js'
import { buildAuthApp } from './helpers/authApp.js'
import { createActors, type Actors } from './helpers/authTokens.js'
import companyRoutes from '../src/routes/companyRoutes.js'
import Company from '../src/models/company.js'

let app: FastifyInstance
let a: Actors
let adminA: Record<string, string>
let adminSemEmpresa: Record<string, string>
let userSemEmpresa: Record<string, string>
let empresaA: string
let empresaB: string

const novaEmpresa = (n: number) => ({
  company: {
    name: `Escritório Novo ${n}`,
    code: `NOVO${n}`,
    cnpj: `9${String(n).padStart(7, '0')}000199`,
    email: `novo${n}@teste.com`,
    phone: '11999990000',
    plano: 'basico',
  },
  admin: {
    nome: `Admin Novo ${n}`,
    email: `admin.novo${n}@teste.com`,
    cpf: '12345678909',
    telefone: '11988880000',
    data_nascimento: '1990-01-01',
    profile_password: 'senha12345',
  },
})

const req = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, headers: Record<string, string> = {}, payload?: unknown) =>
  app.inject({ method, url, headers, ...(payload === undefined ? {} : { payload }) })

const bearer = (payload: Record<string, unknown>) => ({ authorization: `Bearer ${app.jwt.sign(payload)}` })

beforeAll(async () => {
  await sequelize.sync({ force: true })
  app = await buildAuthApp([[companyRoutes, '/api/companies']])
  a = await createActors(app)
  empresaA = a.userA.companyId!
  empresaB = a.userB.companyId!
  adminA = bearer({ id: a.userA.id, empresa_id: empresaA, role: 'ADMIN' })
  adminSemEmpresa = bearer({ id: a.userA.id, empresa_id: null, role: 'ADMIN' })
  userSemEmpresa = bearer({ id: a.userA.id, empresa_id: null, role: 'USER' })
})

afterAll(async () => {
  await app.close()
})

describe('sem login', () => {
  it('criar (mesmo com corpo inválido), listar, ver, editar e excluir → 401', async () => {
    expect((await req('POST', '/api/companies', {}, {})).statusCode).toBe(401)
    expect((await req('POST', '/api/companies', {}, novaEmpresa(1))).statusCode).toBe(401)
    expect((await req('GET', '/api/companies')).statusCode).toBe(401)
    expect((await req('GET', `/api/companies/${empresaA}`)).statusCode).toBe(401)
    expect((await req('PUT', `/api/companies/${empresaA}`, {}, { name: 'Invadida' })).statusCode).toBe(401)
    expect((await req('DELETE', `/api/companies/${empresaA}`)).statusCode).toBe(401)
    expect(await Company.count({ where: { code: 'NOVO1' } })).toBe(0)
  })
})

describe('USER', () => {
  it('lista só a própria empresa, só com id e name', async () => {
    const res = await req('GET', '/api/companies', a.userA.auth)
    expect(res.statusCode).toBe(200)
    const data = res.json().data
    expect(data).toEqual([{ id: empresaA, name: 'Escritório A' }])
  })

  it('vê a própria só com id e name; outra empresa → 404', async () => {
    const propria = await req('GET', `/api/companies/${empresaA}`, a.userA.auth)
    expect(propria.statusCode).toBe(200)
    expect(propria.json().data).toEqual({ id: empresaA, name: 'Escritório A' })
    const outra = await req('GET', `/api/companies/${empresaB}`, a.userA.auth)
    expect(outra.statusCode).toBe(404)
  })

  it('não cria, não edita nem exclui (nem a própria) → 403, sem mudar nada', async () => {
    expect((await req('POST', '/api/companies', a.userA.auth, novaEmpresa(2))).statusCode).toBe(403)
    expect((await req('PUT', `/api/companies/${empresaA}`, a.userA.auth, { active: false, plano: 'enterprise' })).statusCode).toBe(403)
    expect((await req('DELETE', `/api/companies/${empresaA}`, a.userA.auth)).statusCode).toBe(403)
    const empresa = await Company.findByPk(empresaA)
    expect(empresa?.get('active')).toBe(true)
    expect(empresa?.get('plano')).toBe('basico')
    expect(await Company.count({ where: { code: 'NOVO2' } })).toBe(0)
  })

  it('sem empresa: lista vazia', async () => {
    const res = await req('GET', '/api/companies', userSemEmpresa)
    expect(res.statusCode).toBe(200)
    expect(res.json().data).toEqual([])
  })
})

describe('ADMIN', () => {
  it('lista só a própria empresa, com os dados completos', async () => {
    const res = await req('GET', '/api/companies', adminA)
    expect(res.statusCode).toBe(200)
    const data = res.json().data
    expect(data).toHaveLength(1)
    expect(data[0]).toMatchObject({ id: empresaA, name: 'Escritório A', plano: 'basico', active: true })
    expect(data[0]).toHaveProperty('cnpj')
    expect(data[0]).toHaveProperty('custo_mes')
  })

  it('vê a própria completa; outra empresa → 404', async () => {
    const propria = await req('GET', `/api/companies/${empresaA}`, adminA)
    expect(propria.statusCode).toBe(200)
    expect(propria.json().data).toHaveProperty('cnpj')
    expect((await req('GET', `/api/companies/${empresaB}`, adminA)).statusCode).toBe(404)
  })

  it('não cria, não edita nem exclui (nem a própria) → 403', async () => {
    expect((await req('POST', '/api/companies', adminA, novaEmpresa(3))).statusCode).toBe(403)
    expect((await req('PUT', `/api/companies/${empresaA}`, adminA, { name: 'Renomeada' })).statusCode).toBe(403)
    expect((await req('DELETE', `/api/companies/${empresaB}`, adminA)).statusCode).toBe(403)
    expect((await Company.findByPk(empresaA))?.get('name')).toBe('Escritório A')
    expect(await Company.findByPk(empresaB)).not.toBeNull()
  })

  it('sem empresa: lista vazia e ver qualquer empresa → 404', async () => {
    expect((await req('GET', '/api/companies', adminSemEmpresa)).json().data).toEqual([])
    expect((await req('GET', `/api/companies/${empresaA}`, adminSemEmpresa)).statusCode).toBe(404)
  })
})

describe('SUPER-ADMIN', () => {
  it('lista todas, vê qualquer uma e inexistente → 404', async () => {
    const lista = await req('GET', '/api/companies', a.superAdmin.auth)
    expect(lista.statusCode).toBe(200)
    expect(lista.json().data.length).toBeGreaterThanOrEqual(3)
    expect((await req('GET', `/api/companies/${empresaB}`, a.superAdmin.auth)).statusCode).toBe(200)
    expect((await req('GET', '/api/companies/00000000-0000-4000-8000-000000000000', a.superAdmin.auth)).statusCode).toBe(404)
  })

  it('cria, edita e exclui', async () => {
    const criada = await req('POST', '/api/companies', a.superAdmin.auth, novaEmpresa(4))
    expect(criada.statusCode, criada.body).toBe(201)
    const id = (await Company.findOne({ where: { code: 'NOVO4' } }))!.get('id') as string
    const editada = await req('PUT', `/api/companies/${id}`, a.superAdmin.auth, { plano: 'profissional' })
    expect(editada.statusCode).toBe(200)
    expect((await Company.findByPk(id))?.get('plano')).toBe('profissional')
    expect((await req('DELETE', `/api/companies/${id}`, a.superAdmin.auth)).statusCode).toBe(204)
    expect(await Company.findByPk(id)).toBeNull()
  })
})
