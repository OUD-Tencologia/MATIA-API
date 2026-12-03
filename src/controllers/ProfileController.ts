import type { FastifyRequest, FastifyReply } from 'fastify';
import { ProfileService } from '../services/ProfileService.js';
import type { CreateUserDTO, UpdateUserDTO } from '../dtos/UserDTO.js';
import { ADMIN_EDITABLE_FIELDS, UserAccessPolicy, pick, type Requester } from '../services/UserAccessPolicy.js';

export class ProfileController {

  /**
   * 👤 OBTER PERFIL LOGADO (Ajustado)
   * Agora chama o Service enviando apenas o ID do Token JWT.
   */
  static async getSelf(request: FastifyRequest, reply: FastifyReply) {
    const { id } = request.user as { id: string };

    // Simplificado: Service agora só requer o ID para buscar o próprio perfil
    const perfil = await ProfileService.obterMeuPerfil(id);

    return reply.status(200).send(perfil);
  }

  /**
   * 📝 ATUALIZAR PERFIL LOGADO
   */
  static async atualizarSelf(request: FastifyRequest, reply: FastifyReply) {
    const { id, role, empresa_id } = request.user as Requester;
    // Só dados pessoais: papel, status, senha e contadores são ignorados aqui
    const atualizado = await ProfileService.atualizarProprio(id, role, empresa_id, request.body as UpdateUserDTO);

    return reply.send({
      success: true,
      message: 'Seu perfil foi atualizado com sucesso.',
      data: atualizado
    });
  }

  /**
   * 🔍 LISTAR USUÁRIOS (Visão Admin/Super-Admin)
   */
  static async listar(request: FastifyRequest, reply: FastifyReply) {
    const user = request.user as Requester;
    UserAccessPolicy.assertCanManageUsers(user);

    // Forçamos a empresa como null se for Super para garantir que o Repository não filtre
    const empresaBusca = user.role === 'SUPER-ADMIN' ? null : user.empresa_id;

    const usuarios = await ProfileService.listarPorEmpresa(user.role, empresaBusca);

    return reply.send({
      success: true,
      data: usuarios
    });
  }

  /**
   * ➕ CRIAR USUÁRIO
   */
  static async criar(request: FastifyRequest, reply: FastifyReply) {
    const user = request.user as Requester;
    UserAccessPolicy.assertCanManageUsers(user);
    const data = pick(request.body as CreateUserDTO, ADMIN_EDITABLE_FIELDS) as CreateUserDTO;
    UserAccessPolicy.assertCanAssignRole(user, data.role);

    const novoUsuario = await ProfileService.cadastrar(data, user.empresa_id);

    return reply.status(201).send({
      success: true,
      message: 'Usuário cadastrado com sucesso!',
      data: novoUsuario
    });
  }

  /**
   * 🔍 BUSCAR POR ID (Específico)
   */
  static async buscar(request: FastifyRequest, reply: FastifyReply) {
    const { id } = request.params as { id: string };
    const user = request.user as Requester;
    await UserAccessPolicy.assertCanTouch(user, id);

    const usuario = await ProfileService.buscarPorId(id, user.role, user.empresa_id);

    return reply.send({
      success: true,
      data: usuario
    });
  }

  /**
   * 📝 ATUALIZAR USUÁRIO (Admin)
   */
  static async atualizar(request: FastifyRequest, reply: FastifyReply) {
    const { id } = request.params as { id: string };
    const user = request.user as Requester;
    await UserAccessPolicy.assertCanTouch(user, id);
    const data = pick(request.body as UpdateUserDTO, ADMIN_EDITABLE_FIELDS) as UpdateUserDTO;
    UserAccessPolicy.assertCanAssignRole(user, data.role);

    const atualizado = await ProfileService.atualizar(id, user.role, user.empresa_id, data);

    return reply.send({
      success: true,
      message: 'Perfil atualizado com sucesso.',
      data: atualizado
    });
  }

  /**
   * 🗑️ EXCLUIR
   */
  static async excluir(request: FastifyRequest, reply: FastifyReply) {
    const { id } = request.params as { id: string };
    const user = request.user as Requester;
    await UserAccessPolicy.assertCanTouch(user, id);

    await ProfileService.excluir(id, user.role, user.empresa_id);

    return reply.status(204).send();
  }
}