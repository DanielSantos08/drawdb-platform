import { useCallback } from "react";
import { useTranslation } from "react-i18next";

const MESSAGES = {
  pt: {
    // Common
    "common.close": "Fechar",
    "common.cancel": "Cancelar",
    "common.save": "Salvar",
    "common.copy": "Copiar",
    "common.copied": "{{label}} copiado!",
    "common.loading": "Carregando...",
    "common.refresh": "Atualizar",
    "common.you": "Você",
    "common.system": "Sistema",
    "common.never": "Nunca",
    "common.readOnly": "Somente Leitura",
    "common.readOnlyShort": "Leitura",
    "common.readOnlyWarning": "Acesso somente leitura.",

    // Header
    "header.live": "Ao vivo",
    "header.syncing": "Sincronizando...",
    "header.local": "Local",
    "header.workspaces": "Workspaces",
    "header.workspaceTooltip": "Workspaces, equipes e permissões (RBAC)",
    "header.integrations": "Integrações",
    "header.githubSync": "GitHub (DDL & DBML)",
    "header.mcpServer": "Servidor MCP (Agentes IA)",
    "header.ai": "IA",
    "header.aiTooltip": "Abrir/fechar Assistente Arquiteto de IA",
    "header.signIn": "Entrar",
    "header.accountTooltip": "Conta, perfil e chaves de API",
    "header.aiToolLabel": "IA: {{tool}}",

    // MCP Modal
    "mcp.modalTitle": "Servidor MCP (Leitura e Escrita Autenticada)",
    "mcp.manageKeys": "Gerenciar Chaves de API (ddb_live_...)",
    "mcp.description":
      "Conecte agentes de IA usando sua chave pessoal ddb_live_.... O servidor respeita os escopos da chave e as regras RBAC dos seus Workspaces.",
    "mcp.currentDiagramId": "ID do Diagrama Atual",
    "mcp.copyId": "Copiar ID",
    "mcp.streamableHttp": "Configuração Streamable HTTP",
    "mcp.copyJson": "Copiar JSON",
    "mcp.diagramIdLabel": "ID do diagrama",
    "mcp.configLabel": "Configuração MCP",
    "mcp.keyPlaceholder": "Bearer ddb_live_SUA_CHAVE_API",

    // Auth & Account Modal
    "auth.loginTitle": "Entrar na Plataforma",
    "auth.registerTitle": "Criar Conta",
    "auth.accountTitle": "Conta, Segurança & Chaves de API",
    "auth.loginBanner":
      "Faça login para acessar seus workspaces, equipes e sincronização em tempo real.",
    "auth.registerBanner":
      "Crie sua conta para gerenciar workspaces, chaves de API MCP e colaboração em tempo real.",
    "auth.emailOrUsername": "E-mail ou Username",
    "auth.emailOrUsernamePlaceholder": "voce@empresa.com",
    "auth.email": "E-mail",
    "auth.username": "Username",
    "auth.usernamePlaceholder": "joao_silva",
    "auth.displayName": "Nome de exibição",
    "auth.displayNamePlaceholder": "João Silva",
    "auth.password": "Senha",
    "auth.passwordMin": "Senha (mín. 8 caracteres)",
    "auth.signInBtn": "Entrar",
    "auth.registerBtn": "Criar Conta",
    "auth.switchToRegister": "Ainda não tem conta? Cadastre-se",
    "auth.switchToLogin": "Já possui conta? Fazer login",
    "auth.loginSuccess": "Login realizado com sucesso!",
    "auth.registerSuccess": "Conta criada e autenticada!",
    "auth.authError": "Falha na autenticação",
    "auth.invalidCredentials": "E-mail/username ou senha inválidos.",
    "auth.wrongCurrentPassword": "A senha atual está incorreta.",
    "auth.signOut": "Sair",
    "auth.signOutAll": "Sair de todos dispositivos",
    "auth.signedOut": "Sessão encerrada.",
    "auth.signOutError": "Falha ao sair",
    "auth.tabProfile": "Perfil",
    "auth.tabApiKeys": "Chaves de API (MCP)",
    "auth.instanceOwner": "Admin da Instância",
    "auth.profileNameLabel": "Nome exibido no cursor e revisões",
    "auth.avatarColorLabel": "Cor do avatar / cursor",
    "auth.saveProfile": "Salvar Perfil",
    "auth.profileSaved": "Perfil atualizado!",
    "auth.profileError": "Falha ao atualizar perfil",
    "auth.apiKeysIntro":
      "Gere chaves pessoais (ddb_live_...) para autenticar agentes de IA (Cursor, Claude, Windsurf, Antigravity) no servidor MCP herdando suas permissões RBAC.",
    "auth.keyNamePlaceholder": "Nome da chave (ex.: Cursor Notebook)",
    "auth.generateKey": "Gerar Chave",
    "auth.allowWriteScope":
      "Permitir escrita no schema (schema:write) além de leitura",
    "auth.keyNameRequired": "Informe um nome para a chave.",
    "auth.keyCreated":
      "Chave de API criada! Copie agora — só é exibida uma vez.",
    "auth.keyCreateError": "Falha ao gerar chave",
    "auth.keyLoadError": "Falha ao carregar chaves de API",
    "auth.keyRevoked": "Chave revogada.",
    "auth.keyRevokeError": "Falha ao revogar chave",
    "auth.copyNowTitle":
      "Copie sua chave agora — ela não será exibida novamente!",
    "auth.keyCopied": "Chave copiada!",
    "auth.noApiKeys": "Nenhuma chave criada ainda.",
    "auth.revokedBadge": "Revogada",
    "auth.lastUsed": "Último uso",
    "auth.revokeBtn": "Revogar",

    // Workspaces Modal
    "ws.modalTitle": "Workspaces, Equipes & Permissões (RBAC)",
    "ws.activeWorkspace": "Workspace Ativo",
    "ws.createTeamTitle": "Criar Nova Equipe",
    "ws.teamNamePlaceholder": "Nome da equipe (ex.: Engenharia de Dados)",
    "ws.createTeamBtn": "Criar Equipe",
    "ws.teamCreated": 'Equipe "{{name}}" criada!',
    "ws.teamCreateError": "Falha ao criar equipe",
    "ws.membersOf": "Membros de {{name}}",
    "ws.teamKind": "Equipe",
    "ws.personalKind": "Pessoal",
    "ws.invitePlaceholder": "E-mail ou username do membro cadastrado",
    "ws.addBtn": "Adicionar",
    "ws.removeBtn": "Remover",
    "ws.memberUpdated": "Membro adicionado/atualizado!",
    "ws.memberAddError": "Falha ao adicionar membro",
    "ws.roleUpdated": "Papel atualizado!",
    "ws.roleUpdateError": "Falha ao alterar papel",
    "ws.memberRemoved": "Membro removido.",
    "ws.memberRemoveError": "Falha ao remover membro",
    "ws.role.viewer": "Viewer (Somente leitura)",
    "ws.role.editor": "Editor (Cria e edita diagramas)",
    "ws.role.admin": "Admin (Gerencia membros e exclusões)",
    "ws.role.owner": "Owner (Controle total)",
    "ws.roleShort.viewer": "Leitor",
    "ws.roleShort.editor": "Editor",
    "ws.roleShort.admin": "Admin",
    "ws.roleShort.owner": "Proprietário",

    // Share Panel
    "share.noDiagram":
      "Salve ou abra um diagrama do servidor para configurar o compartilhamento.",
    "share.noPermission":
      "Você tem acesso somente leitura a este diagrama e não pode alterar as configurações de compartilhamento.",
    "share.title": "Controle de Acesso e Link Público",
    "share.badgeEdit": "Público Editável",
    "share.badgeView": "Público Leitura",
    "share.badgeRestricted": "Restrito à Equipe",
    "share.optRestrictedTitle": "Restrito ao Workspace",
    "share.optRestrictedDesc": "Apenas membros autenticados da equipe",
    "share.optViewTitle": "Link Público (Somente Leitura)",
    "share.optViewDesc": "Visitantes visualizam em tempo real (sem editar)",
    "share.optEditTitle": "Link Público (Edição Colaborativa)",
    "share.optEditDesc": "Visitantes podem editar (sem poder excluir)",
    "share.rotateToken": "Rotacionar Token do Link",
    "share.revokePublic": "Revogar Acesso Público",
    "share.cleanEmbed": "Modo incorporação limpa (ocultar menus)",
    "share.updated": "Configuração de compartilhamento atualizada!",
    "share.updateError": "Falha ao atualizar compartilhamento",
    "share.rotated": "Novo link gerado (o link anterior foi revogado).",
    "share.rotateError": "Falha ao rotacionar link",
    "share.linkCopied": "Link copiado para a área de transferência!",

    // Server Revisions & Manual Versions Panel
    "rev.emptyDiagram": "Nenhum diagrama remoto aberto no momento.",
    "rev.emptyHistory":
      "Nenhuma versão salva ainda. Crie a primeira versão manual acima.",
    "rev.header": "Versões Salvas ({{count}})",
    "rev.createTitle": "Nova Versão Manual",
    "rev.summaryPlaceholder":
      "Descrição da versão (opcional, ex.: Módulo de pagamentos)",
    "rev.saveVersionBtn": "Salvar v{{version}}",
    "rev.versionCreated": "Versão v{{version}} salva!",
    "rev.versionCreateError": "Falha ao salvar versão",
    "rev.versionBadge": "Versão",
    "rev.current": "Atual",
    "rev.restore": "Restaurar",
    "rev.by": "Por: {{name}}",
    "rev.counts": "{{tables}} tab · {{rels}} rel",
    "rev.loadError": "Falha ao carregar versões",
    "rev.restored": "Restaurado para versão v{{revision}}",
    "rev.restoreError": "Falha ao restaurar versão",
    "rev.source.mcp": "MCP IA",
    "rev.source.ai-assistant": "Assistente IA",
    "rev.source.github-pull": "GitHub Pull",
    "rev.source.collab-delta": "Colaboração",
    "rev.source.import": "Importação",
    "rev.source.restore": "Rollback",
    "rev.source.manual-version": "Versão",
    "rev.source.default": "Auto-save",

    // Separate Changes (Activity Log) Panel
    "chg.button": "Alterações",
    "chg.tooltip": "Histórico automático de alterações (salvo no servidor)",
    "chg.modalTitle": "Alterações",
    "chg.header": "Alterações Recentes ({{count}})",
    "chg.subtitle":
      "Registro automático de edições em tempo real, IA, MCP e auto-save.",
    "chg.empty": "Ainda não há alterações registradas para este diagrama.",
    "chg.loadError": "Falha ao carregar alterações",
    "chg.restored": "Alteração restaurada com sucesso!",
    "chg.restoreError": "Falha ao restaurar alteração",

    // GitHub Sync Modal
    "gh.modalTitle": "Integração GitHub (GitOps · SQL / DBML / JSON / Mermaid)",
    "gh.tabSync": "Sincronizar Diagrama",
    "gh.tabConfig": "Conexão do Workspace",
    "gh.connectBanner":
      "Conecte um Token GitHub na aba 'Conexão do Workspace' antes de executar Push ou Pull.",
    "gh.ownerLabel": "Owner / Organização",
    "gh.ownerPlaceholder": "minha-org",
    "gh.repoLabel": "Repositório",
    "gh.repoPlaceholder": "meu-backend",
    "gh.branchLabel": "Branch base",
    "gh.filePathLabel": "Diretório ou arquivo base",
    "gh.filePathHint":
      "Informe uma pasta (ex.: schemas/pedidos) ou arquivo (ex.: schema/schema.sql).",
    "gh.formatLabel": "Formatos de exportação (escolha um ou mais)",
    "gh.formatSqlDesc": "DDL executável",
    "gh.formatDbmlDesc": "Legível / dbdiagram",
    "gh.formatJsonDesc": "Completo (layout, cores, notas)",
    "gh.formatMermaidDesc": "Diagrama ER para README",
    "gh.formatPrismaDesc": "Schema Prisma ORM (.prisma)",
    "gh.formatDrizzleDesc": "Schema Drizzle ORM TypeScript",
    "gh.formatSqlAlchemyDesc": "Models SQLAlchemy 2.0 Python",
    "gh.formatDjangoDesc": "Models Django ORM Python",
    "gh.includeVersionsLabel":
      "Ao enviar Versões (v1, v2...), arquivar também em versions/vN/",
    "gh.treePreviewTitle": "Estrutura de arquivos no Git",
    "gh.pullFileLabel": "Arquivo para Pull (opcional)",
    "gh.pullFileAuto": "Padrão do vínculo atual",
    "gh.minOneFormat": "Selecione pelo menos um formato de exportação.",
    "gh.commitPlaceholder": "Mensagem de commit (opcional)",
    "gh.prTitlePlaceholder": "Título do Pull Request (opcional)",
    "gh.pushPrBtn": "Push como Pull Request",
    "gh.pushCommitBtn": "Commit Direto na Branch",
    "gh.pullBtn": "Pull do GitHub → Editor",
    "gh.statusIn": "Status em {{name}}",
    "gh.connected": "Conectado ({{hint}})",
    "gh.disconnected": "Desconectado",
    "gh.adminOnly":
      "Apenas Owners ou Admins do workspace podem alterar o token GitHub.",
    "gh.tokenLabel":
      "GitHub Personal Access Token (Fine-grained: Contents + Pull Requests)",
    "gh.apiBaseLabel": "API Base URL (GitHub.com ou GitHub Enterprise)",
    "gh.saveTokenBtn": "Salvar Token (Criptografado)",
    "gh.disconnectBtn": "Desconectar",
    "gh.connectSuccess":
      "Integração GitHub conectada com criptografia AES-256-GCM!",
    "gh.connectError": "Falha ao conectar GitHub",
    "gh.disconnectedToast": "Integração GitHub desconectada.",
    "gh.disconnectError": "Falha ao desconectar",
    "gh.missingRepo": "Informe owner e nome do repositório.",
    "gh.pushSuccess": "Push para o GitHub concluído!",
    "gh.pushError": "Falha no push para o GitHub",
    "gh.pullSuccess": "Schema atualizado a partir do GitHub!",
    "gh.pullError": "Falha ao fazer pull do GitHub",
    "gh.prCreated":
      "Pull Request #{{number}} criado na branch {{branch}}: {{url}}",
    "gh.commitCreated": "Commit {{sha}} enviado para {{branch}} ({{files}})",
    "gh.pullSummary":
      "Pull concluído! {{tables}} tabelas e {{rels}} relacionamentos importados (rev v{{revision}}).",
    "gh.guideTitle": "Como gerar o token em 3 passos",
    "gh.guideOpenBtn": "Gerar Token no GitHub",
    "gh.guideStep1":
      "Em Repository access, marque 'Only select repositories' e escolha os repos desejados (ou 'All repositories').",
    "gh.guideStep2":
      "Em Repository permissions, defina Contents = Read and write e Pull requests = Read and write.",
    "gh.guideStep3":
      "Clique em Generate token, copie o valor github_pat_... e cole no campo ao lado (salvo com criptografia AES-256-GCM).",
    "gh.guideAppNote":
      "Em modo self-hosted (localhost ou intranet), o Fine-grained PAT funciona sem precisar configurar domínio público ou webhooks de um GitHub App.",
    "gh.testBtn": "Testar Conexão",
    "gh.verifiedRepos":
      "Conexão verificada · {{count}} repositório(s) acessível(is)",
    "gh.noReposFound":
      "Token válido, mas nenhum repositório foi retornado. Verifique 'Repository access' no token.",
    "gh.selectRepoLabel": "Selecionar repositório do token",
    "gh.selectRepoPlaceholder": "Buscar repositório conectado (owner/repo)...",
    "gh.manualToggle": "Editar manualmente",
    "gh.openOnGithub": "Abrir no GitHub",
    "gh.linkRepoBtn": "Vincular repositório",
    "gh.notLinkedHint":
      "GitHub conectado no workspace — vincule um repositório para sincronizar versões.",
    "gh.syncOnSave": "Enviar para o GitHub ao salvar versão",
    "gh.modeCommit": "Commit direto",
    "gh.modePr": "Abrir Pull Request",
    "gh.pushVersionBtn": "GitHub",
    "gh.pushVersionTooltip": "Enviar esta versão para o GitHub",
    "gh.pullShortBtn": "Pull",
    "gh.versionPushed": "Versão v{{version}} enviada para o GitHub!",

    // AI Assistant Side Panel
    "ai.title": "Assistente IA",
    "ai.notConfigured": "Não configurado",
    "ai.configBtn": "Config",
    "ai.setupBanner":
      "Configure OpenAI, OpenRouter, Groq, Claude, Gemini ou Ollama local clicando em Config para modelar seu banco via chat.",
    "ai.placeholderWrite":
      "Ex.: Crie tabelas de usuários, pedidos e itens com FKs...",
    "ai.placeholderRead":
      "Pergunte sobre normalização, índices ou consultas SQL...",
    "ai.sendBtn": "Enviar para o Arquiteto IA",
    "ai.chatError": "Falha ao consultar o Assistente de IA",
    "ai.configModalTitle": "Configurar Provedor de IA (BYOK / Ollama)",
    "ai.providerLabel": "Provedor",
    "ai.providerOpenAi": "OpenAI",
    "ai.providerOpenRouter": "OpenRouter",
    "ai.providerGroq": "Groq",
    "ai.providerOllama": "Ollama (Local)",
    "ai.providerAnthropic": "Anthropic (Claude)",
    "ai.providerGemini": "Google Gemini",
    "ai.providerCustom": "OpenAI-Compatible (URL customizada)",
    "ai.advancedUrlToggle": "Editar Base URL avançada",
    "ai.baseUrlLabel": "Base URL",
    "ai.modelLabel": "Modelo",
    "ai.apiKeyLabel":
      "API Key (opcional para Ollama local — criptografada com AES-256-GCM)",
    "ai.apiKeyKeep": "Chave já salva ({{hint}}) — deixe em branco para manter",
    "ai.apiKeyPlaceholder": "sk-... ou vazio para Ollama",
    "ai.configSaved": "Provedor de IA configurado!",
    "ai.configError": "Falha ao salvar configuração de IA",
    "ai.clearChatBtn": "Limpar chat",
    "ai.clearChatSuccess": "Conversa limpa.",
    "ai.thinkingAnalyzing": "Analisando schema atual...",
    "ai.thinkingProvider": "Consultando {{model}}...",
    "ai.thinkingLocalHint":
      "Modelo local (Ollama) pode levar alguns segundos...",
    "ai.thinkingRemoteHint": "Executando ferramentas e elaborando resposta...",
    "ai.runningTool": "Executando {{tool}}...",
    "ai.retryBtn": "Tentar novamente",
    "ai.failedSend":
      "Não foi possível enviar. Verifique a conexão com o provedor.",
    "ai.quickAudit": "Auditar boas práticas do schema",
    "ai.quickLayout": "Organizar layout das tabelas",
    "ai.quickVersion": "Criar versão v1 deste schema",
    "ai.quickIndexes": "Sugerir e criar índices em FKs",
    "ai.emptyHint":
      "Pergunte sobre sua modelagem ou escolha um comando rápido:",

    // New Diagram 3-Step Wizard
    "wiz.step1": "1. Detalhes",
    "wiz.step2": "2. Banco de Dados",
    "wiz.step3": "3. Origem",
    "wiz.pickDbTitle": "Escolha um banco de dados",
    "wiz.pickSourceTitle": "Como começar o diagrama",
    "wiz.continue": "Continuar",
    "wiz.back": "Voltar",
    "wiz.create": "Criar",
    "wiz.next": "Avançar",
    "wiz.importAndOpen": "Importar e Abrir no Editor",
    "wiz.sourceBlank": "Canvas em branco",
    "wiz.sourceBlankDesc": "Projete um novo schema do zero.",
    "wiz.sourceDb": "Importar do banco de dados",
    "wiz.sourceDbDesc":
      "Execute uma consulta somente leitura no seu banco e cole o resultado.",
    "wiz.sourceSql": "Importar de SQL",
    "wiz.sourceSqlDesc": "Cole ou envie comandos CREATE TABLE / DDL.",
    "wiz.sourceDbml": "DBML",
    "wiz.sourceDbmlDesc": "Envie ou cole um arquivo .dbml (ex.: dbdiagram.io).",
    "wiz.sourceJson": "JSON",
    "wiz.sourceJsonDesc":
      "Abra um diagrama .json exportado do drawDB (com layout completo).",
    "wiz.sourceGithub": "Importar do GitHub",
    "wiz.sourceGithubDesc":
      "Conecte seu repositório e importe .sql, .dbml ou .drawdb.json direto do Git.",
    "wiz.notSupported": "Não suportado",
    "wiz.uploadFileBtn": "Carregar arquivo",
    "wiz.pasteCodePlaceholder":
      "Cole o conteúdo aqui ou carregue um arquivo acima...",
    "wiz.queryStepHint":
      "1. Execute esta consulta somente leitura no seu banco {{db}} e copie o JSON retornado:",
    "wiz.pasteQueryResult": "2. Cole o resultado JSON abaixo:",
    "wiz.githubConnectTitle": "Conecte o GitHub neste workspace",
    "wiz.githubConnectSubtitle":
      "Gere um Fine-grained PAT em 3 passos — assim que conectar, seus repositórios aparecerão aqui automaticamente.",
    "wiz.githubSelectFile":
      "Arquivo de schema no repositório (.drawdb.json, .sql ou .dbml)",
    "wiz.githubNoFiles":
      "Nenhum arquivo .sql, .dbml ou .json encontrado nesta branch. Você pode digitar o caminho manualmente.",
    "wiz.githubManualFile": "Caminho do arquivo no repositório",
    "wiz.githubKeepLinked":
      "Manter diagrama vinculado ao repositório (habilita Push/Pull e Versões no Git)",
    "wiz.githubMissingFile":
      "Selecione ou informe o caminho de um arquivo .sql, .dbml ou .json.",
    "wiz.codeRequired":
      "Cole o conteúdo ou carregue um arquivo antes de importar.",

    // Relationship Line Edit Mode
    "relEdit.badge": "Editando linha",
    "relEdit.hint": "Arraste os segmentos (Esc para sair)",
    "relEdit.resetRoute": "Resetar rota",
    "relEdit.properties": "Detalhes",
    "relEdit.done": "Concluir",

    // Portal / Auth Full-Page
    "portal.brandTagline": "Plataforma Self-Hosted de Modelagem SQL",
    "portal.heroTitle": "Projete bancos de dados em equipe, com IA e MCP.",
    "portal.heroDesc":
      "Colaboração em tempo real, versionamento manual, sincronização bidirecional com GitHub e servidor MCP nativo rodando na sua infraestrutura.",
    "portal.featRealtime": "Colaboração ao vivo por WebSocket",
    "portal.featAi": "Arquiteto de IA (BYOK / Ollama)",
    "portal.featMcp": "Servidor MCP com 50 tools",
    "portal.featRbac": "Workspaces, equipes e RBAC",
    "portal.bootstrapNotice":
      "Primeiro acesso detectado: crie sua conta para começar a usar esta instância. As permissões de equipes são gerenciadas individualmente em cada workspace.",
    "portal.signupDisabled":
      "Cadastro público desativado nesta instância. Solicite um link de convite a um administrador.",
    "portal.confirmPassword": "Confirmar senha",
    "portal.passwordMismatch": "As senhas não conferem.",
    "portal.invalidEmail": "Informe um e-mail válido.",
    "portal.invalidUsername":
      "Use 3 a 32 caracteres (letras, números, _, . ou -).",
    "portal.weakPassword": "A senha precisa ter pelo menos 8 caracteres.",
    "portal.strengthWeak": "Fraca",
    "portal.strengthMedium": "Média",
    "portal.strengthStrong": "Forte",
    "portal.inviteTitle": "Convite para Workspace",
    "portal.inviteDesc":
      'Você foi convidado para entrar em "{{workspace}}" como {{role}}.',
    "portal.inviteAcceptBtn": "Aceitar convite e abrir workspace",
    "portal.inviteInvalid":
      "Este link de convite é inválido, expirado ou já foi utilizado.",
    "portal.inviteExpired": "Este link de convite expirou.",
    "portal.inviteUsed": "Este link de convite já foi utilizado.",
    "portal.inviteAccepted": "Convite aceito! Bem-vindo à equipe.",
    "portal.skipToContent": "Pular para o conteúdo principal",

    // Dashboard Shell & Navigation
    "dash.nav.diagrams": "Diagramas",
    "dash.nav.templates": "Templates",
    "dash.nav.team": "Equipe & Permissões",
    "dash.nav.integrations": "Integrações",
    "dash.nav.apiKeys": "Chaves de API & MCP",
    "dash.nav.settings": "Perfil & Preferências",
    "dash.newDiagram": "Novo Diagrama",
    "dash.importSchema": "Importar SQL / DBML",
    "dash.backToDashboard": "Voltar ao Dashboard",
    "dash.allWorkspaces": "Todos os Workspaces",
    "dash.searchPlaceholder": "Buscar diagramas por nome ou descrição...",
    "dash.filterAllDialects": "Todos os bancos",
    "dash.filterStarred": "Favoritos",
    "dash.sortRecent": "Mais recentes",
    "dash.sortName": "Nome (A-Z)",
    "dash.sortTables": "Mais tabelas",
    "dash.sortLabel": "Ordenar diagramas",
    "dash.viewGrid": "Visualização em grade",
    "dash.viewList": "Visualização em lista",
    "dash.copySuffix": "(Cópia)",
    "dash.draftBadge": "Rascunho",
    "dash.emptyDiagramsTitle": "Nenhum diagrama encontrado",
    "dash.emptyDiagramsDesc":
      "Crie seu primeiro diagrama SQL ou comece por um template pronto.",
    "dash.emptyStarredDesc":
      "Você ainda não favoritou nenhum diagrama neste workspace.",
    "dash.diagramName": "Nome do diagrama",
    "dash.diagramNamePlaceholder": "Ex.: Core E-commerce",
    "dash.diagramDesc": "Descrição (opcional)",
    "dash.diagramDescPlaceholder":
      "Ex.: Domínio de clientes, pedidos e pagamentos",
    "dash.dialectLabel": "Banco de dados (Dialeto SQL)",
    "dash.workspaceLabel": "Workspace de destino",
    "dash.createAndOpen": "Criar e Abrir no Editor",
    "dash.openEditor": "Abrir no Editor",
    "dash.rename": "Renomear / Editar",
    "dash.moreActions": "Ações do diagrama",
    "dash.duplicate": "Duplicar",
    "dash.moveWorkspace": "Mover para outro Workspace",
    "dash.delete": "Excluir",
    "dash.deleteConfirmTitle": "Excluir diagrama?",
    "dash.deleteConfirmDesc":
      'Tem certeza que deseja excluir "{{name}}"? Essa ação remove o diagrama e seu histórico permanentemente.',
    "dash.diagramCreated": "Diagrama criado!",
    "dash.diagramDuplicated": "Diagrama duplicado!",
    "dash.diagramUpdated": "Diagrama atualizado!",
    "dash.diagramDeleted": "Diagrama excluído.",
    "dash.starAdded": "Adicionado aos favoritos.",
    "dash.starRemoved": "Removido dos favoritos.",
    "dash.tablesCount": "{{count}} tabelas",
    "dash.relsCount": "{{count}} rel.",
    "dash.resultsCount": "{{count}} diagrama(s)",
    "dash.templatesTitle": "Templates Prontos",
    "dash.templatesSubtitle":
      "Comece rápido a partir de modelos prontos e salve diretamente no seu workspace.",
    "dash.useTemplate": "Usar Template",

    // Teams & Invites Page
    "team.pageTitle": "Equipe, Workspaces & Permissões",
    "team.pageSubtitle":
      "Gerencie seus workspaces, membros, papéis RBAC e links de convite.",
    "team.renameWorkspace": "Renomear Workspace",
    "team.deleteWorkspace": "Excluir Equipe",
    "team.deleteWorkspaceConfirm":
      'Excluir a equipe "{{name}}"? Todos os diagramas dentro dela serão removidos.',
    "team.workspaceRenamed": "Workspace renomeado!",
    "team.workspaceDeleted": "Equipe excluída.",
    "team.invitesTitle": "Links de Convite",
    "team.invitesSubtitle":
      "Gere um link de uso único (válido por 7 dias) para novos membros entrarem nesta equipe.",
    "team.inviteEmailPlaceholder":
      "E-mail específico (opcional — vazio permite qualquer e-mail)",
    "team.createInviteBtn": "Gerar Link de Convite",
    "team.inviteCreated": "Link de convite gerado! Copie agora.",
    "team.inviteRevoked": "Convite revogado.",
    "team.noInvites": "Nenhum convite pendente.",
    "team.inviteStatusAccepted": "Aceito",
    "team.inviteStatusExpired": "Expirado",
    "team.inviteStatusPending": "Pendente",
    "team.anyEmail": "Qualquer e-mail",
    "team.membersTitle": "Membros do Workspace",
    "team.memberCountOne": "1 membro",
    "team.memberCountMany": "{{count}} membros",
    "team.personalHint":
      "Workspaces pessoais são individuais. Crie ou selecione uma Equipe acima para gerenciar membros, papéis RBAC e links de convite.",
    "team.inviteCopyTitle":
      "Link de convite pronto — compartilhe com o convidado:",
    "team.inviteLinkLabel": "Link de convite",

    // Integrations Page
    "int.pageTitle": "Integrações & API",
    "int.pageSubtitle":
      "Centralize as integrações do workspace (Assistente de IA e GitHub) e suas chaves pessoais para agentes MCP.",
    "int.tabAi": "Assistente de IA",
    "int.tabGithub": "GitHub",
    "int.tabMcp": "MCP & Chaves de API",
    "int.scopeWorkspace": "Workspace",
    "int.scopePersonal": "Sua Conta",
    "int.aiCardTitle": "Assistente Arquiteto de IA (BYOK / Ollama)",
    "int.aiCardDesc":
      "Usado no chat do Arquiteto IA dentro do Editor e na importação assistida de SQL.",
    "int.aiConfigured": "Configurado ({{model}})",
    "int.quickPresets": "Atalhos de provedor",
    "int.ghCardTitle": "Conexão GitHub (Versionamento DDL & DBML)",
    "int.ghCardDesc":
      "Permite fazer Push (PR/Commit) e Pull de esquemas SQL/DBML diretamente do Editor.",
    "int.adminRequired":
      "Apenas Owners ou Admins deste workspace podem editar credenciais de integração.",

    // MCP & API Keys Page
    "dev.pageTitle": "Chaves de API & Servidor MCP",
    "dev.pageSubtitle":
      "Conecte Cursor, Claude Desktop, Windsurf, Antigravity ou agentes próprios via Streamable HTTP.",
    "dev.expiryLabel": "Validade",
    "dev.expiryNever": "Sem expiração",
    "dev.expiry30": "30 dias",
    "dev.expiry90": "90 dias",
    "dev.expiry365": "1 ano",
    "dev.expiresAt": "Expira em",
    "dev.mcpEndpointTitle": "Configuração Streamable HTTP (Universal)",
    "dev.endpointLabel": "Endpoint HTTP",
    "dev.mcpToolsTitle": "44 Tools MCP Disponíveis",
    "dev.readTools": "Leitura (schema:read)",
    "dev.writeTools": "Escrita e Modelagem (schema:write)",

    // Settings (Profile, Preferences & Security)
    "set.pageTitle": "Perfil, Preferências & Segurança",
    "set.pageSubtitle":
      "Personalize sua experiência sincronizada entre dispositivos e gerencie sua segurança.",
    "set.tabProfile": "Perfil",
    "set.tabPreferences": "Preferências",
    "set.tabSecurity": "Segurança & Sessões",
    "set.prefsSaved": "Preferências sincronizadas!",
    "set.themeLabel": "Tema visual",
    "set.themeLight": "Claro (Light)",
    "set.themeDark": "Escuro (Dark)",
    "set.languageLabel": "Idioma da interface",
    "set.defaultDbLabel": "Banco de dados padrão para novos diagramas",
    "set.editorPrefsTitle": "Preferências padrão do Editor",
    "set.prefGrid": "Exibir grade no canvas",
    "set.prefSnap": "Alinhar à grade (Snap to Grid)",
    "set.prefDataTypes": "Exibir tipos de dados nas colunas",
    "set.prefCardinality": "Exibir cardinalidade (1 / n)",
    "set.prefRelLabels": "Exibir nomes nos relacionamentos",
    "set.prefComments": "Exibir comentários das tabelas",
    "set.prefAutosave": "Salvamento automático",
    "set.changePasswordTitle": "Alterar Senha",
    "set.changePasswordHint":
      "Ao trocar sua senha, todas as outras sessões ativas em outros dispositivos serão encerradas automaticamente.",
    "set.currentPassword": "Senha atual",
    "set.newPassword": "Nova senha (mín. 8 caracteres)",
    "set.confirmNewPassword": "Confirmar nova senha",
    "set.updatePasswordBtn": "Atualizar Senha",
    "set.passwordUpdated": "Senha alterada e outras sessões encerradas!",
    "set.sessionsTitle": "Sessões Ativas (Dispositivos)",
    "set.sessionsSubtitle":
      "Dispositivos atualmente autenticados na sua conta via cookie HttpOnly.",
    "set.currentDevice": "Sessão atual",
    "set.lastSeen": "Último acesso",
    "set.expires": "Expira em",
    "set.revokeSession": "Encerrar",
    "set.sessionRevoked": "Sessão encerrada.",
    "set.openDashboard": "Dashboard",
    "set.colorSwatchLabel": "Cor {{hex}}",
    "common.copyFailed":
      "Não foi possível copiar para a área de transferência.",
    "gh.formatGraphmlDesc": "Grafo GraphML 1.0 XML (Gephi, Cytoscape, yEd)",
    "gh.formatGraphqlDesc": "GraphQL SDL (tipos, relações, inputs e queries)",
    "gh.formatPgqDesc": "ISO SQL:2023 SQL/PGQ (CREATE PROPERTY GRAPH)",

    // Graph Explorer & Dynamic Search
    "graph.button": "Grafo",
    "graph.tooltip":
      "Explorador de Grafo interativo, busca dinâmica, caminho de JOIN e Blast Radius",
    "graph.title": "Explorador de Grafo & Busca Dinâmica",
    "graph.nodes": "nós",
    "graph.edges": "arestas",
    "graph.refresh": "Atualizar",
    "graph.searchPlaceholder":
      "Buscar tabelas, colunas, tipos, FKs ou comentários (destaca vizinhos)...",
    "graph.matches": "resultados",
    "graph.empty": "Adicione tabelas ao diagrama para visualizar o grafo.",
    "graph.clickHint": "Clique em um nó para ver o Blast Radius",
    "graph.tabTopology": "Topologia",
    "graph.tabPath": "Caminho JOIN",
    "graph.tabBlast": "Blast Radius",
    "graph.tabExport": "Exportar",
    "graph.components": "Componentes",
    "graph.cycles": "Ciclos FK",
    "graph.density": "Densidade",
    "graph.topHubs": "Principais Hubs (maior grau)",
    "graph.bridgeTables": "Tabelas Ponte (N:N)",
    "graph.orphanTables": "Tabelas Isoladas (órfãs)",
    "graph.searchResults": "Resultados da busca",
    "graph.fromTable": "Tabela origem",
    "graph.toTable": "Tabela destino",
    "graph.findPathBtn": "Calcular Menor Caminho & SQL JOIN",
    "graph.hops": "saltos",
    "graph.noPath": "Nenhum caminho de FK encontrado entre estas tabelas.",
    "graph.selectTable": "Selecionar tabela",
    "graph.analyzeBtn": "Analisar Impacto",
    "graph.impacted": "tabelas impactadas",
    "graph.loadError": "Falha ao carregar a topologia do grafo.",
    "graph.pathError": "Falha ao calcular caminho entre tabelas.",
    "graph.blastError": "Falha ao analisar blast radius.",
    "graph.exportError": "Falha ao gerar exportação.",
    "graph.exportEmpty": "Nenhum conteúdo gerado.",
  },
  en: {
    // Common
    "common.close": "Close",
    "common.cancel": "Cancel",
    "common.save": "Save",
    "common.copy": "Copy",
    "common.copied": "{{label}} copied!",
    "common.loading": "Loading...",
    "common.refresh": "Refresh",
    "common.you": "You",
    "common.system": "System",
    "common.never": "Never",
    "common.readOnly": "Read-Only",
    "common.readOnlyShort": "Read-Only",
    "common.readOnlyWarning": "Read-only access.",

    // Header
    "header.live": "Live",
    "header.syncing": "Syncing...",
    "header.local": "Local",
    "header.workspaces": "Workspaces",
    "header.workspaceTooltip": "Workspaces, teams & permissions (RBAC)",
    "header.integrations": "Integrations",
    "header.githubSync": "GitHub (DDL & DBML)",
    "header.mcpServer": "MCP Server (AI Agents)",
    "header.ai": "AI",
    "header.aiTooltip": "Toggle AI Architect Assistant",
    "header.signIn": "Sign In",
    "header.accountTooltip": "Account, profile & API keys",
    "header.aiToolLabel": "AI: {{tool}}",

    // MCP Modal
    "mcp.modalTitle": "MCP Server (Authenticated Read & Write)",
    "mcp.manageKeys": "Manage API Keys (ddb_live_...)",
    "mcp.description":
      "Connect AI agents using your personal ddb_live_... key. The server enforces your key scopes and Workspace RBAC rules.",
    "mcp.currentDiagramId": "Current Diagram ID",
    "mcp.copyId": "Copy ID",
    "mcp.streamableHttp": "Streamable HTTP Configuration",
    "mcp.copyJson": "Copy JSON",
    "mcp.diagramIdLabel": "Diagram ID",
    "mcp.configLabel": "MCP Configuration",
    "mcp.keyPlaceholder": "Bearer ddb_live_YOUR_API_KEY",

    // Auth & Account Modal
    "auth.loginTitle": "Sign In to Platform",
    "auth.registerTitle": "Create Account",
    "auth.accountTitle": "Account, Security & API Keys",
    "auth.loginBanner":
      "Sign in to access your workspaces, teams, and real-time collaboration.",
    "auth.registerBanner":
      "Create your account to manage workspaces, MCP API keys, and real-time collaboration.",
    "auth.emailOrUsername": "Email or Username",
    "auth.emailOrUsernamePlaceholder": "you@company.com",
    "auth.email": "Email",
    "auth.username": "Username",
    "auth.usernamePlaceholder": "jane_doe",
    "auth.displayName": "Display Name",
    "auth.displayNamePlaceholder": "Jane Doe",
    "auth.password": "Password",
    "auth.passwordMin": "Password (min. 8 characters)",
    "auth.signInBtn": "Sign In",
    "auth.registerBtn": "Create Account",
    "auth.switchToRegister": "Don't have an account yet? Sign up",
    "auth.switchToLogin": "Already have an account? Sign in",
    "auth.loginSuccess": "Signed in successfully!",
    "auth.registerSuccess": "Account created and signed in!",
    "auth.authError": "Authentication failed",
    "auth.invalidCredentials": "Invalid email/username or password.",
    "auth.wrongCurrentPassword": "Current password is incorrect.",
    "auth.signOut": "Sign Out",
    "auth.signOutAll": "Sign out all devices",
    "auth.signedOut": "Signed out.",
    "auth.signOutError": "Failed to sign out",
    "auth.tabProfile": "Profile",
    "auth.tabApiKeys": "API Keys (MCP)",
    "auth.instanceOwner": "Instance Admin",
    "auth.profileNameLabel": "Display name on cursors and revisions",
    "auth.avatarColorLabel": "Avatar / cursor color",
    "auth.saveProfile": "Save Profile",
    "auth.profileSaved": "Profile updated!",
    "auth.profileError": "Failed to update profile",
    "auth.apiKeysIntro":
      "Generate personal keys (ddb_live_...) to authenticate AI agents (Cursor, Claude, Windsurf, Antigravity) against the MCP server inheriting your RBAC permissions.",
    "auth.keyNamePlaceholder": "Key name (e.g. Cursor Laptop)",
    "auth.generateKey": "Generate Key",
    "auth.allowWriteScope":
      "Allow schema write access (schema:write) in addition to read",
    "auth.keyNameRequired": "Please enter a name for the key.",
    "auth.keyCreated": "API key created! Copy it now — it is only shown once.",
    "auth.keyCreateError": "Failed to generate key",
    "auth.keyLoadError": "Failed to load API keys",
    "auth.keyRevoked": "API key revoked.",
    "auth.keyRevokeError": "Failed to revoke API key",
    "auth.copyNowTitle": "Copy your key now — it will not be shown again!",
    "auth.keyCopied": "Key copied!",
    "auth.noApiKeys": "No API keys created yet.",
    "auth.revokedBadge": "Revoked",
    "auth.lastUsed": "Last used",
    "auth.revokeBtn": "Revoke",

    // Workspaces Modal
    "ws.modalTitle": "Workspaces, Teams & Permissions (RBAC)",
    "ws.activeWorkspace": "Active Workspace",
    "ws.createTeamTitle": "Create New Team",
    "ws.teamNamePlaceholder": "Team name (e.g. Data Engineering)",
    "ws.createTeamBtn": "Create Team",
    "ws.teamCreated": 'Team "{{name}}" created!',
    "ws.teamCreateError": "Failed to create team",
    "ws.membersOf": "Members of {{name}}",
    "ws.teamKind": "Team",
    "ws.personalKind": "Personal",
    "ws.invitePlaceholder": "Registered member email or username",
    "ws.addBtn": "Add",
    "ws.removeBtn": "Remove",
    "ws.memberUpdated": "Member added/updated!",
    "ws.memberAddError": "Failed to add member",
    "ws.roleUpdated": "Role updated!",
    "ws.roleUpdateError": "Failed to update role",
    "ws.memberRemoved": "Member removed.",
    "ws.memberRemoveError": "Failed to remove member",
    "ws.role.viewer": "Viewer (Read-only)",
    "ws.role.editor": "Editor (Create & edit diagrams)",
    "ws.role.admin": "Admin (Manage members & deletions)",
    "ws.role.owner": "Owner (Full control)",
    "ws.roleShort.viewer": "Viewer",
    "ws.roleShort.editor": "Editor",
    "ws.roleShort.admin": "Admin",
    "ws.roleShort.owner": "Owner",

    // Share Panel
    "share.noDiagram": "Save or open a server diagram to configure sharing.",
    "share.noPermission":
      "You have read-only access to this diagram and cannot change sharing settings.",
    "share.title": "Access Control & Public Link",
    "share.badgeEdit": "Public Editable",
    "share.badgeView": "Public View",
    "share.badgeRestricted": "Team Restricted",
    "share.optRestrictedTitle": "Workspace Restricted",
    "share.optRestrictedDesc": "Authenticated team members only",
    "share.optViewTitle": "Public Link (Read-Only)",
    "share.optViewDesc": "Visitors view live in real time (cannot edit)",
    "share.optEditTitle": "Public Link (Collaborative Edit)",
    "share.optEditDesc": "Visitors can edit (cannot delete diagram)",
    "share.rotateToken": "Rotate Link Token",
    "share.revokePublic": "Revoke Public Access",
    "share.cleanEmbed": "Clean embed mode (hide menus)",
    "share.updated": "Sharing settings updated!",
    "share.updateError": "Failed to update sharing settings",
    "share.rotated": "New link generated (previous link was revoked).",
    "share.rotateError": "Failed to rotate link",
    "share.linkCopied": "Link copied to clipboard!",

    // Server Revisions & Manual Versions Panel
    "rev.emptyDiagram": "No remote diagram is currently open.",
    "rev.emptyHistory":
      "No versions saved yet. Create your first manual version above.",
    "rev.header": "Saved Versions ({{count}})",
    "rev.createTitle": "New Manual Version",
    "rev.summaryPlaceholder": "Version note (optional, e.g. Payments module)",
    "rev.saveVersionBtn": "Save v{{version}}",
    "rev.versionCreated": "Version v{{version}} saved!",
    "rev.versionCreateError": "Failed to save version",
    "rev.versionBadge": "Version",
    "rev.current": "Latest",
    "rev.restore": "Restore",
    "rev.by": "By: {{name}}",
    "rev.counts": "{{tables}} tbl · {{rels}} rel",
    "rev.loadError": "Failed to load versions",
    "rev.restored": "Restored to version v{{revision}}",
    "rev.restoreError": "Failed to restore version",
    "rev.source.mcp": "MCP AI",
    "rev.source.ai-assistant": "AI Assistant",
    "rev.source.github-pull": "GitHub Pull",
    "rev.source.collab-delta": "Collaboration",
    "rev.source.import": "Import",
    "rev.source.restore": "Rollback",
    "rev.source.manual-version": "Version",
    "rev.source.default": "Auto-save",

    // Separate Changes (Activity Log) Panel
    "chg.button": "Changes",
    "chg.tooltip": "Automatic change history (saved on server)",
    "chg.modalTitle": "Changes",
    "chg.header": "Recent Changes ({{count}})",
    "chg.subtitle": "Automatic log of live edits, AI, MCP, and auto-saves.",
    "chg.empty": "No changes recorded for this diagram yet.",
    "chg.loadError": "Failed to load changes",
    "chg.restored": "Change restored successfully!",
    "chg.restoreError": "Failed to restore change",

    // GitHub Sync Modal
    "gh.modalTitle":
      "GitHub Integration (GitOps · SQL / DBML / JSON / Mermaid)",
    "gh.tabSync": "Sync Diagram",
    "gh.tabConfig": "Workspace Connection",
    "gh.connectBanner":
      "Connect a GitHub Token in the 'Workspace Connection' tab before running Push or Pull.",
    "gh.ownerLabel": "Owner / Organization",
    "gh.ownerPlaceholder": "my-org",
    "gh.repoLabel": "Repository",
    "gh.repoPlaceholder": "my-backend",
    "gh.branchLabel": "Base branch",
    "gh.filePathLabel": "Base directory or file path",
    "gh.filePathHint":
      "Provide a folder (e.g. schemas/orders) or file path (e.g. schema/schema.sql).",
    "gh.formatLabel": "Export formats (select one or more)",
    "gh.formatSqlDesc": "Executable DDL",
    "gh.formatDbmlDesc": "Readable / dbdiagram",
    "gh.formatJsonDesc": "Lossless (layout, colors, notes)",
    "gh.formatMermaidDesc": "ERD for README/docs",
    "gh.formatPrismaDesc": "Prisma ORM schema (.prisma)",
    "gh.formatDrizzleDesc": "Drizzle ORM TypeScript schema",
    "gh.formatSqlAlchemyDesc": "SQLAlchemy 2.0 Python models",
    "gh.formatDjangoDesc": "Django ORM Python models",
    "gh.includeVersionsLabel":
      "When pushing Versions (v1, v2...), also archive under versions/vN/",
    "gh.treePreviewTitle": "Git directory structure preview",
    "gh.pullFileLabel": "File to pull (optional)",
    "gh.pullFileAuto": "Default linked path",
    "gh.minOneFormat": "Select at least one export format.",
    "gh.commitPlaceholder": "Commit message (optional)",
    "gh.prTitlePlaceholder": "Pull Request title (optional)",
    "gh.pushPrBtn": "Push as Pull Request",
    "gh.pushCommitBtn": "Direct Commit to Branch",
    "gh.pullBtn": "Pull from GitHub → Editor",
    "gh.statusIn": "Status in {{name}}",
    "gh.connected": "Connected ({{hint}})",
    "gh.disconnected": "Disconnected",
    "gh.adminOnly":
      "Only workspace Owners or Admins can configure the GitHub token.",
    "gh.tokenLabel":
      "GitHub Personal Access Token (Fine-grained: Contents + Pull Requests)",
    "gh.apiBaseLabel": "API Base URL (GitHub.com or GitHub Enterprise)",
    "gh.saveTokenBtn": "Save Token (Encrypted)",
    "gh.disconnectBtn": "Disconnect",
    "gh.connectSuccess":
      "GitHub integration connected with AES-256-GCM encryption!",
    "gh.connectError": "Failed to connect GitHub",
    "gh.disconnectedToast": "GitHub integration disconnected.",
    "gh.disconnectError": "Failed to disconnect",
    "gh.missingRepo": "Please enter repository owner and name.",
    "gh.pushSuccess": "Push to GitHub completed!",
    "gh.pushError": "Failed to push to GitHub",
    "gh.pullSuccess": "Schema updated from GitHub!",
    "gh.pullError": "Failed to pull from GitHub",
    "gh.prCreated":
      "Pull Request #{{number}} created on branch {{branch}}: {{url}}",
    "gh.commitCreated": "Commit {{sha}} pushed to {{branch}} ({{files}})",
    "gh.pullSummary":
      "Pull completed! {{tables}} tables and {{rels}} relationships imported (rev v{{revision}}).",
    "gh.guideTitle": "Generate your token in 3 steps",
    "gh.guideOpenBtn": "Generate Token on GitHub",
    "gh.guideStep1":
      "Under Repository access, choose 'Only select repositories' and pick your repos (or 'All repositories').",
    "gh.guideStep2":
      "Under Repository permissions, set Contents = Read and write and Pull requests = Read and write.",
    "gh.guideStep3":
      "Click Generate token, copy the github_pat_... secret, and paste it here (encrypted with AES-256-GCM).",
    "gh.guideAppNote":
      "In self-hosted deployments (localhost or intranet), a Fine-grained PAT works out of the box without requiring a public domain or GitHub App webhooks.",
    "gh.testBtn": "Test Connection",
    "gh.verifiedRepos":
      "Connection verified · {{count}} accessible repository(ies)",
    "gh.noReposFound":
      "Token is valid, but no repositories were returned. Check 'Repository access' on your token.",
    "gh.selectRepoLabel": "Pick repository from connected token",
    "gh.selectRepoPlaceholder":
      "Search accessible repositories (owner/repo)...",
    "gh.manualToggle": "Edit manually",
    "gh.openOnGithub": "Open on GitHub",
    "gh.linkRepoBtn": "Link repository",
    "gh.notLinkedHint":
      "GitHub is connected in this workspace — link a repository to sync versions.",
    "gh.syncOnSave": "Also push to GitHub on save",
    "gh.modeCommit": "Direct commit",
    "gh.modePr": "Open Pull Request",
    "gh.pushVersionBtn": "GitHub",
    "gh.pushVersionTooltip": "Push this version to GitHub",
    "gh.pullShortBtn": "Pull",
    "gh.versionPushed": "Version v{{version}} pushed to GitHub!",

    // AI Assistant Side Panel
    "ai.title": "AI Assistant",
    "ai.notConfigured": "Not configured",
    "ai.configBtn": "Config",
    "ai.setupBanner":
      "Configure OpenAI, OpenRouter, Groq, Claude, Gemini, or local Ollama by clicking Config to design your database via chat.",
    "ai.placeholderWrite":
      "E.g. Create users, orders, and order_items tables with FKs...",
    "ai.placeholderRead": "Ask about normalization, indexes, or SQL queries...",
    "ai.sendBtn": "Send to AI Architect",
    "ai.chatError": "Failed to reach AI Assistant",
    "ai.configModalTitle": "Configure AI Provider (BYOK / Ollama)",
    "ai.providerLabel": "Provider",
    "ai.providerOpenAi": "OpenAI",
    "ai.providerOpenRouter": "OpenRouter",
    "ai.providerGroq": "Groq",
    "ai.providerOllama": "Ollama (Local)",
    "ai.providerAnthropic": "Anthropic (Claude)",
    "ai.providerGemini": "Google Gemini",
    "ai.providerCustom": "OpenAI-Compatible (Custom URL)",
    "ai.advancedUrlToggle": "Edit custom Base URL",
    "ai.baseUrlLabel": "Base URL",
    "ai.modelLabel": "Model",
    "ai.apiKeyLabel":
      "API Key (optional for local Ollama — encrypted with AES-256-GCM)",
    "ai.apiKeyKeep": "Key already saved ({{hint}}) — leave blank to keep",
    "ai.apiKeyPlaceholder": "sk-... or empty for Ollama",
    "ai.configSaved": "AI provider configured!",
    "ai.configError": "Failed to save AI configuration",
    "ai.clearChatBtn": "Clear chat",
    "ai.clearChatSuccess": "Conversation cleared.",
    "ai.thinkingAnalyzing": "Analyzing current schema...",
    "ai.thinkingProvider": "Querying {{model}}...",
    "ai.thinkingLocalHint": "Local model (Ollama) may take a few seconds...",
    "ai.thinkingRemoteHint": "Running tools and crafting reply...",
    "ai.runningTool": "Running {{tool}}...",
    "ai.retryBtn": "Retry",
    "ai.failedSend": "Failed to send. Check your provider connection.",
    "ai.quickAudit": "Audit schema best practices",
    "ai.quickLayout": "Auto-arrange table layout",
    "ai.quickVersion": "Save version v1 of this schema",
    "ai.quickIndexes": "Add indexes for foreign keys",
    "ai.emptyHint": "Ask about your schema or pick a quick command:",

    // New Diagram 3-Step Wizard
    "wiz.step1": "1. Details",
    "wiz.step2": "2. Database",
    "wiz.step3": "3. Source",
    "wiz.pickDbTitle": "Pick a database",
    "wiz.pickSourceTitle": "How to start your diagram",
    "wiz.continue": "Continue",
    "wiz.back": "Back",
    "wiz.create": "Create",
    "wiz.next": "Next",
    "wiz.importAndOpen": "Import & Open in Editor",
    "wiz.sourceBlank": "Blank canvas",
    "wiz.sourceBlankDesc": "Design a new schema from scratch.",
    "wiz.sourceDb": "Import from database",
    "wiz.sourceDbDesc":
      "Run a read-only query against your database and paste the result.",
    "wiz.sourceSql": "Import from SQL",
    "wiz.sourceSqlDesc": "Paste or upload CREATE TABLE statements.",
    "wiz.sourceDbml": "DBML",
    "wiz.sourceDbmlDesc":
      "Upload or paste a .dbml file (e.g. from dbdiagram.io).",
    "wiz.sourceJson": "JSON",
    "wiz.sourceJsonDesc": "Open a lossless .json diagram exported from drawDB.",
    "wiz.sourceGithub": "Import from GitHub",
    "wiz.sourceGithubDesc":
      "Connect your repository and import .sql, .dbml, or .drawdb.json straight from Git.",
    "wiz.notSupported": "Not supported",
    "wiz.uploadFileBtn": "Upload file",
    "wiz.pasteCodePlaceholder": "Paste content here or upload a file above...",
    "wiz.queryStepHint":
      "1. Run this read-only query against your {{db}} database and copy the JSON output:",
    "wiz.pasteQueryResult": "2. Paste the JSON query result below:",
    "wiz.githubConnectTitle": "Connect GitHub in this workspace",
    "wiz.githubConnectSubtitle":
      "Generate a Fine-grained PAT in 3 steps — as soon as you connect, your repositories will load right here.",
    "wiz.githubSelectFile":
      "Schema file in repository (.drawdb.json, .sql, or .dbml)",
    "wiz.githubNoFiles":
      "No .sql, .dbml, or .json files found on this branch. You can enter a file path manually.",
    "wiz.githubManualFile": "Repository file path",
    "wiz.githubKeepLinked":
      "Keep diagram linked to this repository (enables Push/Pull & Git versions)",
    "wiz.githubMissingFile":
      "Select or enter a .sql, .dbml, or .json file path.",
    "wiz.codeRequired": "Paste content or upload a file before importing.",

    // Relationship Line Edit Mode
    "relEdit.badge": "Editing line",
    "relEdit.hint": "Drag segments to adjust (Esc to exit)",
    "relEdit.resetRoute": "Reset route",
    "relEdit.properties": "Details",
    "relEdit.done": "Done",

    // Portal / Auth Full-Page
    "portal.brandTagline": "Self-Hosted SQL Modeling Platform",
    "portal.heroTitle":
      "Design database schemas together, powered by AI & MCP.",
    "portal.heroDesc":
      "Real-time collaboration, manual versioning, bidirectional GitHub DDL/DBML sync, and a native MCP server running on your own infrastructure.",
    "portal.featRealtime": "Live WebSocket collaboration",
    "portal.featAi": "Embedded AI Architect (BYOK / Ollama)",
    "portal.featMcp": "50-tool Streamable HTTP MCP server",
    "portal.featRbac": "Workspaces, teams & RBAC",
    "portal.bootstrapNotice":
      "First run detected: create your account to get started on this instance. Team permissions are managed per workspace.",
    "portal.signupDisabled":
      "Public registration is disabled on this instance. Ask an administrator for an invite link.",
    "portal.confirmPassword": "Confirm password",
    "portal.passwordMismatch": "Passwords do not match.",
    "portal.invalidEmail": "Please enter a valid email address.",
    "portal.invalidUsername":
      "Use 3–32 characters (letters, numbers, _, . or -).",
    "portal.weakPassword": "Password must be at least 8 characters long.",
    "portal.strengthWeak": "Weak",
    "portal.strengthMedium": "Medium",
    "portal.strengthStrong": "Strong",
    "portal.inviteTitle": "Workspace Invitation",
    "portal.inviteDesc":
      'You have been invited to join "{{workspace}}" as {{role}}.',
    "portal.inviteAcceptBtn": "Accept invite & open workspace",
    "portal.inviteInvalid":
      "This invite link is invalid, expired, or already used.",
    "portal.inviteExpired": "This invite link has expired.",
    "portal.inviteUsed": "This invite link has already been used.",
    "portal.inviteAccepted": "Invite accepted! Welcome to the team.",
    "portal.skipToContent": "Skip to main content",

    // Dashboard Shell & Navigation
    "dash.nav.diagrams": "Diagrams",
    "dash.nav.templates": "Templates",
    "dash.nav.team": "Team & Permissions",
    "dash.nav.integrations": "Integrations",
    "dash.nav.apiKeys": "API Keys & MCP",
    "dash.nav.settings": "Profile & Preferences",
    "dash.newDiagram": "New Diagram",
    "dash.importSchema": "Import SQL / DBML",
    "dash.backToDashboard": "Back to Dashboard",
    "dash.allWorkspaces": "All Workspaces",
    "dash.searchPlaceholder": "Search diagrams by name or description...",
    "dash.filterAllDialects": "All databases",
    "dash.filterStarred": "Starred",
    "dash.sortRecent": "Recently updated",
    "dash.sortName": "Name (A-Z)",
    "dash.sortTables": "Most tables",
    "dash.sortLabel": "Sort diagrams",
    "dash.viewGrid": "Grid view",
    "dash.viewList": "List view",
    "dash.copySuffix": "(Copy)",
    "dash.draftBadge": "Draft",
    "dash.emptyDiagramsTitle": "No diagrams found",
    "dash.emptyDiagramsDesc":
      "Create your first SQL diagram or start from a ready-made template.",
    "dash.emptyStarredDesc":
      "You haven't starred any diagrams in this workspace yet.",
    "dash.diagramName": "Diagram name",
    "dash.diagramNamePlaceholder": "E.g. Core E-commerce",
    "dash.diagramDesc": "Description (optional)",
    "dash.diagramDescPlaceholder":
      "E.g. Customers, orders, and payments domain",
    "dash.dialectLabel": "Database engine (SQL Dialect)",
    "dash.workspaceLabel": "Target workspace",
    "dash.createAndOpen": "Create & Open in Editor",
    "dash.openEditor": "Open in Editor",
    "dash.rename": "Rename / Edit",
    "dash.moreActions": "Diagram actions",
    "dash.duplicate": "Duplicate",
    "dash.moveWorkspace": "Move to Workspace",
    "dash.delete": "Delete",
    "dash.deleteConfirmTitle": "Delete diagram?",
    "dash.deleteConfirmDesc":
      'Are you sure you want to permanently delete "{{name}}" and its revision history?',
    "dash.diagramCreated": "Diagram created!",
    "dash.diagramDuplicated": "Diagram duplicated!",
    "dash.diagramUpdated": "Diagram updated!",
    "dash.diagramDeleted": "Diagram deleted.",
    "dash.starAdded": "Added to starred.",
    "dash.starRemoved": "Removed from starred.",
    "dash.tablesCount": "{{count}} tables",
    "dash.relsCount": "{{count}} rel.",
    "dash.resultsCount": "{{count}} diagram(s)",
    "dash.templatesTitle": "Starter Templates",
    "dash.templatesSubtitle":
      "Kickstart modeling from pre-built database templates saved straight to your workspace.",
    "dash.useTemplate": "Use Template",

    // Teams & Invites Page
    "team.pageTitle": "Team, Workspaces & Permissions",
    "team.pageSubtitle":
      "Manage your workspaces, team members, RBAC roles, and invite links.",
    "team.renameWorkspace": "Rename Workspace",
    "team.deleteWorkspace": "Delete Team",
    "team.deleteWorkspaceConfirm":
      'Delete team "{{name}}"? All diagrams inside it will be permanently removed.',
    "team.workspaceRenamed": "Workspace renamed!",
    "team.workspaceDeleted": "Team deleted.",
    "team.invitesTitle": "Invite Links",
    "team.invitesSubtitle":
      "Generate a single-use invite link (valid 7 days) so new members can join this team.",
    "team.inviteEmailPlaceholder":
      "Specific email (optional — blank allows any email)",
    "team.createInviteBtn": "Generate Invite Link",
    "team.inviteCreated": "Invite link created! Copy it now.",
    "team.inviteRevoked": "Invite revoked.",
    "team.noInvites": "No pending invites.",
    "team.inviteStatusAccepted": "Accepted",
    "team.inviteStatusExpired": "Expired",
    "team.inviteStatusPending": "Pending",
    "team.anyEmail": "Any email",
    "team.membersTitle": "Workspace Members",
    "team.memberCountOne": "1 member",
    "team.memberCountMany": "{{count}} members",
    "team.personalHint":
      "Personal workspaces are single-user. Create or select a Team workspace above to manage members, RBAC roles, and invite links.",
    "team.inviteCopyTitle": "Invite link ready — share it with your teammate:",
    "team.inviteLinkLabel": "Invite link",

    // Integrations Page
    "int.pageTitle": "Integrations & API",
    "int.pageSubtitle":
      "Manage shared workspace integrations (AI Architect & GitHub) and your personal MCP API keys.",
    "int.tabAi": "AI Assistant",
    "int.tabGithub": "GitHub",
    "int.tabMcp": "MCP & API Keys",
    "int.scopeWorkspace": "Workspace",
    "int.scopePersonal": "Personal",
    "int.aiCardTitle": "AI Architect Assistant (BYOK / Ollama)",
    "int.aiCardDesc":
      "Powers the embedded AI Architect chat inside the Editor and AI-assisted SQL import.",
    "int.aiConfigured": "Configured ({{model}})",
    "int.quickPresets": "Provider presets",
    "int.ghCardTitle": "GitHub Connection (DDL & DBML Versioning)",
    "int.ghCardDesc":
      "Enables Pull Request / Commit pushes and bidirectional schema pulls inside the Editor.",
    "int.adminRequired":
      "Only workspace Owners or Admins can manage integration credentials.",

    // MCP & API Keys Page
    "dev.pageTitle": "API Keys & MCP Server",
    "dev.pageSubtitle":
      "Connect Cursor, Claude Desktop, Windsurf, Antigravity, or custom agents via Streamable HTTP.",
    "dev.expiryLabel": "Expiration",
    "dev.expiryNever": "No expiration",
    "dev.expiry30": "30 days",
    "dev.expiry90": "90 days",
    "dev.expiry365": "1 year",
    "dev.expiresAt": "Expires",
    "dev.mcpEndpointTitle": "Streamable HTTP Configuration (Universal)",
    "dev.endpointLabel": "HTTP Endpoint",
    "dev.mcpToolsTitle": "44 Available MCP Tools",
    "dev.readTools": "Read (schema:read)",
    "dev.writeTools": "Write & Modeling (schema:write)",

    // Settings (Profile, Preferences & Security)
    "set.pageTitle": "Profile, Preferences & Security",
    "set.pageSubtitle":
      "Personalize your experience synced across devices and manage account security.",
    "set.tabProfile": "Profile",
    "set.tabPreferences": "Preferences",
    "set.tabSecurity": "Security & Sessions",
    "set.prefsSaved": "Preferences synced!",
    "set.themeLabel": "Color theme",
    "set.themeLight": "Light",
    "set.themeDark": "Dark",
    "set.languageLabel": "Interface language",
    "set.defaultDbLabel": "Default SQL dialect for new diagrams",
    "set.editorPrefsTitle": "Default Editor Preferences",
    "set.prefGrid": "Show canvas grid",
    "set.prefSnap": "Snap to grid",
    "set.prefDataTypes": "Show column data types",
    "set.prefCardinality": "Show relationship cardinality (1 / n)",
    "set.prefRelLabels": "Show relationship labels",
    "set.prefComments": "Show table comments",
    "set.prefAutosave": "Auto-save enabled",
    "set.changePasswordTitle": "Change Password",
    "set.changePasswordHint":
      "Changing your password automatically signs out all other active devices.",
    "set.currentPassword": "Current password",
    "set.newPassword": "New password (min. 8 characters)",
    "set.confirmNewPassword": "Confirm new password",
    "set.updatePasswordBtn": "Update Password",
    "set.passwordUpdated": "Password updated and other sessions revoked!",
    "set.sessionsTitle": "Active Sessions (Devices)",
    "set.sessionsSubtitle":
      "Devices currently signed into your account via HttpOnly session cookie.",
    "set.currentDevice": "Current session",
    "set.lastSeen": "Last active",
    "set.expires": "Expires",
    "set.revokeSession": "Revoke",
    "set.sessionRevoked": "Session revoked.",
    "set.openDashboard": "Dashboard",
    "set.colorSwatchLabel": "Color {{hex}}",
    "common.copyFailed": "Failed to copy to clipboard.",
    "gh.formatGraphmlDesc": "GraphML 1.0 XML graph (Gephi, Cytoscape, yEd)",
    "gh.formatGraphqlDesc": "GraphQL SDL (types, relations, inputs & queries)",
    "gh.formatPgqDesc": "ISO SQL:2023 SQL/PGQ (CREATE PROPERTY GRAPH)",

    // Graph Explorer & Dynamic Search
    "graph.button": "Graph",
    "graph.tooltip":
      "Interactive Graph Explorer, dynamic search, JOIN pathfinder & Blast Radius",
    "graph.title": "Graph Explorer & Dynamic Search",
    "graph.nodes": "nodes",
    "graph.edges": "edges",
    "graph.refresh": "Refresh",
    "graph.searchPlaceholder":
      "Search tables, columns, types, FKs or comments (highlights neighbors)...",
    "graph.matches": "matches",
    "graph.empty": "Add tables to the diagram to visualize the graph.",
    "graph.clickHint": "Click a node to inspect Blast Radius",
    "graph.tabTopology": "Topology",
    "graph.tabPath": "JOIN Path",
    "graph.tabBlast": "Blast Radius",
    "graph.tabExport": "Export",
    "graph.components": "Components",
    "graph.cycles": "FK Cycles",
    "graph.density": "Density",
    "graph.topHubs": "Top Hubs (highest degree)",
    "graph.bridgeTables": "Bridge Tables (M:N)",
    "graph.orphanTables": "Isolated Tables (orphans)",
    "graph.searchResults": "Search results",
    "graph.fromTable": "From table",
    "graph.toTable": "To table",
    "graph.findPathBtn": "Find Shortest Path & SQL JOIN",
    "graph.hops": "hops",
    "graph.noPath": "No FK path found between these tables.",
    "graph.selectTable": "Select table",
    "graph.analyzeBtn": "Analyze Impact",
    "graph.impacted": "impacted tables",
    "graph.loadError": "Failed to load graph topology.",
    "graph.pathError": "Failed to compute table path.",
    "graph.blastError": "Failed to analyze blast radius.",
    "graph.exportError": "Failed to generate export.",
    "graph.exportEmpty": "No output generated.",
  },
};

export function resolvePlatformLocale(language) {
  const normalized = String(language || "").toLowerCase();
  if (normalized.startsWith("pt")) return "pt";
  return "en";
}

export function translatePlatform(language, key, params) {
  const locale = resolvePlatformLocale(language);
  const template = MESSAGES[locale]?.[key] ?? MESSAGES.en[key] ?? key;
  if (!params) return template;
  return template.replace(/\{\{(\w+)\}\}/g, (_, name) =>
    params[name] !== undefined && params[name] !== null
      ? String(params[name])
      : "",
  );
}

export function translateApiError(
  language,
  err,
  fallbackKey = "auth.authError",
) {
  const msg = String(err?.message || "");
  if (/current password is incorrect/i.test(msg)) {
    return translatePlatform(language, "auth.wrongCurrentPassword");
  }
  if (
    err?.code === "INVALID_CREDENTIALS" ||
    /invalid email\/username or password|invalid credentials/i.test(msg)
  ) {
    return translatePlatform(language, "auth.invalidCredentials");
  }
  if (/invite link has expired/i.test(msg)) {
    return translatePlatform(language, "portal.inviteExpired");
  }
  if (/invite link has already been used/i.test(msg)) {
    return translatePlatform(language, "portal.inviteUsed");
  }
  if (/invite link is invalid|invite.*not found/i.test(msg)) {
    return translatePlatform(language, "portal.inviteInvalid");
  }
  return msg || translatePlatform(language, fallbackKey);
}

export function usePlatformI18n() {
  const { i18n } = useTranslation();
  const language = i18n?.resolvedLanguage || i18n?.language || "en";

  const pt = useCallback(
    (key, params) => translatePlatform(language, key, params),
    [language],
  );

  const ptError = useCallback(
    (err, fallbackKey) => translateApiError(language, err, fallbackKey),
    [language],
  );

  return {
    pt,
    ptError,
    locale: resolvePlatformLocale(language),
    language,
  };
}
