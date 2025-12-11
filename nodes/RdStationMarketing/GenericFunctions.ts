import type {
IExecuteFunctions,
IHttpRequestMethods,
IHttpRequestOptions,
IDataObject,
INodePropertyOptions,
ILoadOptionsFunctions,
JsonObject,
} from 'n8n-workflow';
import { NodeApiError } from 'n8n-workflow';

/**
 * Interface para erros da API RD Station
 */
interface RDStationError {
	error_type?: string;
	error_message?: string;
	validation_rules?: IDataObject;
	path?: string;
}

interface RDStationErrorResponse {
	errors?: RDStationError[] | RDStationError | IDataObject;
}

/**
 * Formata as mensagens de erro da API RD Station de forma legível
 */
function formatRDStationError(errorData: RDStationErrorResponse, httpCode?: string): string {
	const messages: string[] = [];

	if (!errorData.errors) {
		return 'Ocorreu um erro desconhecido na API do RD Station';
	}

	// Caso 1: Array de erros (ex: erro de autenticação)
	if (Array.isArray(errorData.errors)) {
		errorData.errors.forEach((error: RDStationError) => {
			if (error.error_type && error.error_message) {
				messages.push(`[${error.error_type}] ${error.error_message}`);
				if (error.path) {
					messages.push(`  Campo: ${error.path}`);
				}
			}
		});
	}
	// Caso 2: Objeto de erro simples (ex: 404, 415)
	else if (errorData.errors.error_type && errorData.errors.error_message) {
		const error = errorData.errors as RDStationError;
		messages.push(`[${error.error_type}] ${error.error_message}`);
	}
	// Caso 3: Erros de validação por campo (ex: email inválido, nome vazio)
	else if (typeof errorData.errors === 'object') {
		Object.entries(errorData.errors).forEach(([field, fieldErrors]) => {
			if (Array.isArray(fieldErrors)) {
				fieldErrors.forEach((error: RDStationError) => {
					if (error.error_type && error.error_message) {
						messages.push(`Campo "${field}": [${error.error_type}] ${error.error_message}`);
					}
				});
			}
		});
	}

	if (messages.length === 0) {
		messages.push(`Erro HTTP ${httpCode || 'desconhecido'}`);
		messages.push(JSON.stringify(errorData.errors, null, 2));
	}

	return messages.join('\n');
}

/**
 * Gera descrições amigáveis baseadas no código HTTP e tipo de erro
 */
function getErrorDescription(httpCode: string, errorType?: string): string {
	const descriptions: { [key: string]: string } = {
		'400': 'A requisição enviada está malformada ou contém dados inválidos. Verifique os parâmetros enviados.',
		'401': 'Não autorizado. Verifique suas credenciais OAuth2 e tente reconectar sua conta.',
		'403': 'Acesso negado. Sua conta pode não ter permissão para esta operação.',
		'404': 'O recurso solicitado não foi encontrado no RD Station.',
		'415': 'Tipo de conteúdo não suportado. Verifique se está enviando JSON válido.',
		'422': 'Os dados enviados não puderam ser processados. Verifique o formato dos campos.',
		'429': 'Limite de requisições excedido. Aguarde alguns minutos antes de tentar novamente.',
		'500': 'Erro interno do servidor RD Station. Tente novamente mais tarde.',
	};

	// Descrições específicas por tipo de erro
	const specificDescriptions: { [key: string]: string } = {
		'UNAUTHORIZED': 'Token de acesso inválido ou expirado. Reconecte sua conta nas credenciais.',
		'INVALID_REFRESH_TOKEN': 'O refresh token está inválido ou foi revogado. Você precisa reconectar sua conta.',
		'EXPIRED_CODE_GRANT': 'O código de autorização expirou. Inicie o processo de autenticação novamente.',
		'UNABLE_TO_LOAD_CDP_SCHEMA': 'A API Key pertence ao RD Station CRM, não ao RD Station Marketing. Verifique suas credenciais.',
		'RESOURCE_NOT_FOUND': 'O contato ou recurso solicitado não existe no RD Station.',
		'EMAIL_ALREADY_IN_USE': 'Este email já está cadastrado. Use o método de atualização (PATCH) ao invés de criar.',
		'RATE_LIMIT_EXCEDDED': 'Você excedeu o limite de requisições permitido. Aguarde antes de fazer novas chamadas.',
		'VALUES_MUST_BE_LOWERCASE': 'Tags devem conter apenas letras minúsculas.',
		'INVALID_FIELDS': 'Você está tentando modificar campos que não existem ou são somente leitura.',
		'CONFLICTING_FIELD': 'O campo usado para identificar o contato não pode estar no corpo da requisição.',
	};

	if (errorType && specificDescriptions[errorType]) {
		return specificDescriptions[errorType];
	}

	return descriptions[httpCode] || 'Ocorreu um erro ao se comunicar com a API do RD Station.';
}

/**
 * Faz requisições HTTP para a API do RD Station com tratamento completo de erros
 */
export async function rdStationApiRequest(
	this: IExecuteFunctions | ILoadOptionsFunctions,
	method: IHttpRequestMethods,
	endpoint: string,
	body: IDataObject = {},
	qs: IDataObject = {},
	uri?: string,
): Promise<any> {
	const options: IHttpRequestOptions = {
		method,
		body,
		qs,
		url: uri || `https://api.rd.services${endpoint}`,
		json: true,
	};

	try {
		return await this.helpers.requestWithAuthentication.call(
			this,
			'rdStationMarketingOAuth2Api',
			options,
		);
	} catch (error: any) {
		// Extrai informações do erro
		const httpCode = error.httpCode || error.statusCode || error.response?.status?.toString();
		const errorBody = error.response?.body || error.body || {};
		
		// Formata a mensagem de erro detalhada
		const errorMessage = formatRDStationError(errorBody, httpCode);
		
		// Obtém o tipo de erro principal (se existir)
		let mainErrorType: string | undefined;
		if (errorBody.errors) {
			if (Array.isArray(errorBody.errors) && errorBody.errors.length > 0) {
				mainErrorType = errorBody.errors[0].error_type;
			} else if (errorBody.errors.error_type) {
				mainErrorType = errorBody.errors.error_type;
			}
		}

		// Gera descrição amigável
		const description = getErrorDescription(httpCode, mainErrorType);

		// Prepara opções do erro com informações completas
		const errorOptions = {
			message: `Erro na API RD Station (${httpCode}): ${mainErrorType || 'Erro desconhecido'}`,
			description: `${description}\n\nDetalhes:\n${errorMessage}`,
			httpCode,
		};

		// Adiciona dados brutos do erro para debug (se disponível)
		const errorData: JsonObject = {
			...error,
			rdStationError: errorBody,
			httpCode,
			errorType: mainErrorType,
		};

		throw new NodeApiError(this.getNode(), errorData, errorOptions);
	}
}

/**
 * Faz múltiplas requisições para paginar resultados
 */
export async function rdStationApiRequestAllItems(
	this: IExecuteFunctions,
	method: IHttpRequestMethods,
	endpoint: string,
	body: IDataObject = {},
	qs: IDataObject = {},
): Promise<any[]> {
	const returnData: any[] = [];
	let responseData;
	
	qs.page = 1;
	qs.page_size = 100; // Tamanho máximo por página

	do {
		responseData = await rdStationApiRequest.call(this, method, endpoint, body, qs);
		
		if (responseData.contacts) {
			returnData.push(...responseData.contacts);
		} else if (Array.isArray(responseData)) {
			returnData.push(...responseData);
		} else {
			returnData.push(responseData);
		}

		// Verifica se há mais páginas
		if (responseData.contacts && responseData.contacts.length === qs.page_size) {
			qs.page = (qs.page as number) + 1;
		} else {
			break;
		}
	} while (true);

	return returnData;
}

/**
 * Valida email antes de fazer requisição
 */
export function validateEmail(email: string): boolean {
	const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
	return emailRegex.test(email);
}

/**
 * Valida UUID v4
 */
export function validateUUID(uuid: string): boolean {
	const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
	return uuidRegex.test(uuid);
}

/**
 * Normaliza tags (converte para minúsculas e remove duplicatas)
 */
export function normalizeTags(tags: string | string[]): string[] {
	let tagArray: string[];
	
	if (typeof tags === 'string') {
		tagArray = tags.split(',').map(tag => tag.trim());
	} else {
		tagArray = tags;
	}

	// Converte para minúsculas e remove duplicatas
	return [...new Set(tagArray.map(tag => tag.toLowerCase()))];
}

export function validateJSON(json: string | undefined): any {
	let result;
	try {
		result = JSON.parse(json!);
	} catch (exception) {
		result = undefined;
	}
	return result;
}

export function keysToSnakeCase(obj: any): any {
	if (obj === null || typeof obj !== 'object') {
		return obj;
	}
	
	if (Array.isArray(obj)) {
		return obj.map(keysToSnakeCase);
	}
	
	const result: any = {};
	for (const key in obj) {
		if (obj.hasOwnProperty(key)) {
			const snakeKey = key.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
			result[snakeKey] = keysToSnakeCase(obj[key]);
		}
	}
	
	return result;
}

export function processWebhookData(data: any): any {
	if (!data || typeof data !== 'object') {
		return data;
	}

	// Processa os dados do webhook do RD Station
	if (data.leads && Array.isArray(data.leads)) {
		return data.leads.map((lead: any) => ({
			id: lead.id,
			email: lead.email,
			name: lead.name,
			company: lead.company,
			job_title: lead.job_title,
			phone: lead.phone,
			created_at: lead.created_at,
			updated_at: lead.updated_at,
			tags: lead.tags,
			custom_fields: lead.custom_fields,
		}));
	}

	return data;
}

export function prepareLeadData(obj: any): any {
	if (obj === null || typeof obj !== 'object') {
		return obj;
	}
	
	// Tag fields, split comma-separated tags into an array
	if (obj.tags) {
		obj.tags = obj.tags.split(',').map((tag: string) => tag.trim());
	}

	// Prepare Birth Date field
	if (obj.birthdate) {
		obj.birthdate = obj.birthdate.split(' ')[0]; // Format to YYYY-MM-DD
	}

	// Prepare custom fields
	if ( obj.customFields && obj.customFields.field && Array.isArray(obj.customFields.field) ) {
		obj.customFields.field.forEach((item: any) => {
			if (!item.name.startsWith('cf_')) 
				item.name = 'cf_' + item.name; // Ensure custom fields start with 'cf_'
			obj[item.name] = item.value;
		});
		delete obj.customFields;
	}
	
	return obj;
}

export function sortOptionParameters(
	optionParameters: INodePropertyOptions[],
): INodePropertyOptions[] {
	optionParameters.sort((a, b) => {
		const aName = a.name.toLowerCase();
		const bName = b.name.toLowerCase();
		if (aName < bName) {
			return -1;
		}
		if (aName > bName) {
			return 1;
		}
		return 0;
	});

	return optionParameters;
}
