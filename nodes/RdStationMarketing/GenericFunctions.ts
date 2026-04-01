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
 * Interface for RD Station API errors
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
 * Formats RD Station API error messages into readable text
 */
function formatRDStationError(errorData: RDStationErrorResponse, httpCode?: string): string {
	const messages: string[] = [];

	if (!errorData.errors) {
		return 'An unknown error occurred in the RD Station API';
	}

	// Case 1: Array of errors (e.g. authentication error)
	if (Array.isArray(errorData.errors)) {
		errorData.errors.forEach((error: RDStationError) => {
			if (error.error_type && error.error_message) {
				messages.push(`[${error.error_type}] ${error.error_message}`);
				if (error.path) {
					messages.push(`  Field: ${error.path}`);
				}
			}
		});
	}
	// Case 2: Simple error object (e.g. 404, 415)
	else if (errorData.errors.error_type && errorData.errors.error_message) {
		const error = errorData.errors as RDStationError;
		messages.push(`[${error.error_type}] ${error.error_message}`);
	}
	// Case 3: Field-level validation errors (e.g. invalid email, empty name)
	else if (typeof errorData.errors === 'object') {
		Object.entries(errorData.errors).forEach(([field, fieldErrors]) => {
			if (Array.isArray(fieldErrors)) {
				fieldErrors.forEach((error: RDStationError) => {
					if (error.error_type && error.error_message) {
						messages.push(`Field "${field}": [${error.error_type}] ${error.error_message}`);
					}
				});
			}
		});
	}

	if (messages.length === 0) {
		messages.push(`HTTP Error ${httpCode || 'unknown'}`);
		messages.push(JSON.stringify(errorData.errors, null, 2));
	}

	return messages.join('\n');
}

/**
 * Generates friendly descriptions based on HTTP code and error type
 */
function getErrorDescription(httpCode: string, errorType?: string): string {
	const descriptions: { [key: string]: string } = {
		'400': 'The request is malformed or contains invalid data. Check the parameters sent.',
		'401': 'Unauthorized. Check your OAuth2 credentials and try reconnecting your account.',
		'403': 'Access denied. Your account may not have permission for this operation.',
		'404': 'The requested resource was not found in RD Station.',
		'415': 'Unsupported content type. Make sure you are sending valid JSON.',
		'422': 'The data sent could not be processed. Check the field formats.',
		'429': 'Request limit exceeded. Wait a few minutes before trying again.',
		'500': 'Internal RD Station server error. Please try again later.',
	};

	// Descriptions specific to error type
	const specificDescriptions: { [key: string]: string } = {
		'UNAUTHORIZED': 'Invalid or expired access token. Reconnect your account in the credentials.',
		'INVALID_REFRESH_TOKEN': 'The refresh token is invalid or has been revoked. You need to reconnect your account.',
		'EXPIRED_CODE_GRANT': 'The authorization code has expired. Start the authentication process again.',
		'UNABLE_TO_LOAD_CDP_SCHEMA': 'The API Key belongs to RD Station CRM, not RD Station Marketing. Check your credentials.',
		'RESOURCE_NOT_FOUND': 'The requested contact or resource does not exist in RD Station.',
		'EMAIL_ALREADY_IN_USE': 'This email is already registered. Use the update method (PATCH) instead of create.',
		'RATE_LIMIT_EXCEDDED': 'You have exceeded the allowed request limit. Wait before making new calls.',
		'VALUES_MUST_BE_LOWERCASE': 'Tags must contain only lowercase letters.',
		'INVALID_FIELDS': 'You are trying to modify fields that do not exist or are read-only.',
		'CONFLICTING_FIELD': 'The field used to identify the contact cannot be included in the request body.',
	};

	if (errorType && specificDescriptions[errorType]) {
		return specificDescriptions[errorType];
	}

	return descriptions[httpCode] || 'An error occurred while communicating with the RD Station API.';
}

/**
 * Makes HTTP requests to the RD Station API with full error handling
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
		return await this.helpers.httpRequestWithAuthentication.call(
			this,
			'rdStationMarketingOAuth2Api',
			options,
		);
	} catch (error: any) {
		// Extract error information
		const httpCode = error.httpCode || error.statusCode || error.response?.status?.toString();
		const errorBody = error.response?.body || error.body || {};

		// Format detailed error message
		const errorMessage = formatRDStationError(errorBody, httpCode);

		// Get the main error type (if any)
		let mainErrorType: string | undefined;
		if (errorBody.errors) {
			if (Array.isArray(errorBody.errors) && errorBody.errors.length > 0) {
				mainErrorType = errorBody.errors[0].error_type;
			} else if (errorBody.errors.error_type) {
				mainErrorType = errorBody.errors.error_type;
			}
		}

		// Generate friendly description
		const description = getErrorDescription(httpCode, mainErrorType);

		// Prepare error options with full details
		const errorOptions = {
			message: `RD Station API Error (${httpCode}): ${mainErrorType || 'Unknown error'}`,
			description: `${description}\n\nDetails:\n${errorMessage}`,
			httpCode,
		};

		// Attach raw error data for debugging (if available)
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
 * Makes multiple requests to paginate through results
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
	qs.page_size = 100; // Maximum page size

	do {
		responseData = await rdStationApiRequest.call(this, method, endpoint, body, qs);

		if (responseData.contacts) {
			returnData.push(...responseData.contacts);
		} else if (Array.isArray(responseData)) {
			returnData.push(...responseData);
		} else {
			returnData.push(responseData);
		}

		// Check if there are more pages
		if (responseData.contacts && responseData.contacts.length === qs.page_size) {
			qs.page = (qs.page as number) + 1;
		} else {
			break;
		}
	} while (true);

	return returnData;
}

/**
 * Validates email before making a request
 */
export function validateEmail(email: string): boolean {
	const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
	return emailRegex.test(email);
}

/**
 * Validates UUID v4
 */
export function validateUUID(uuid: string): boolean {
	const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
	return uuidRegex.test(uuid);
}

/**
 * Normalizes tags (converts to lowercase and removes duplicates)
 */
export function normalizeTags(tags: string | string[]): string[] {
	let tagArray: string[];

	if (typeof tags === 'string') {
		tagArray = tags.split(',').map(tag => tag.trim());
	} else {
		tagArray = tags;
	}

	// Convert to lowercase and remove duplicates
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

	// Processes RD Station webhook data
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
