import {
	IDataObject,
	IExecuteFunctions,
	IHttpRequestOptions,
	INodeExecutionData,
	INodeProperties,
	INodeType,
	INodeTypeDescription,
	JsonObject,
	NodeApiError,
	NodeConnectionTypes,
	NodeOperationError,
} from 'n8n-workflow';

type HttpMethod = 'GET' | 'POST' | 'PATCH' | 'DELETE';

interface RequestShape {
	method: HttpMethod;
	endpoint: string;
	body?: IDataObject;
}

const API_BASE_URL = 'https://api.bolna.ai';

const EXECUTION_STATUS_OPTIONS = [
	{ name: 'Scheduled', value: 'scheduled' },
	{ name: 'Queued', value: 'queued' },
	{ name: 'Rescheduled', value: 'rescheduled' },
	{ name: 'Initiated', value: 'initiated' },
	{ name: 'Ringing', value: 'ringing' },
	{ name: 'In Progress', value: 'in-progress' },
	{ name: 'Call Disconnected', value: 'call-disconnected' },
	{ name: 'Completed', value: 'completed' },
	{ name: 'No Answer', value: 'no-answer' },
	{ name: 'Busy', value: 'busy' },
	{ name: 'Failed', value: 'failed' },
	{ name: 'Canceled', value: 'canceled' },
	{ name: 'Stopped', value: 'stopped' },
	{ name: 'Error', value: 'error' },
	{ name: 'Balance Low', value: 'balance-low' },
];

const rawBodyField: INodeProperties = {
	displayName: 'Advanced Raw Body (JSON)',
	name: 'rawBody',
	type: 'json',
	default: '',
	description:
		'Additional JSON merged into the request body after the structured fields above. Top-level keys here override structured values.',
};

const DEFAULT_TASKS = JSON.stringify(
	[
		{
			task_type: 'conversation',
			toolchain: { execution: 'sequential', pipelines: [['transcriber', 'llm', 'synthesizer']] },
			tools_config: {
				llm_agent: {
					agent_type: 'simple_llm_agent',
					agent_flow_type: 'streaming',
					llm_config: {
						provider: 'openai',
						model: 'gpt-4.1-mini',
						max_tokens: 150,
						temperature: 0.2,
					},
				},
				synthesizer: {
					provider: 'elevenlabs',
					provider_config: {
						voice: 'Nila',
						voice_id: 'V9LCAAi4tTlqe9JadbCo',
						model: 'eleven_turbo_v2_5',
					},
					stream: true,
					buffer_size: 250,
					audio_format: 'wav',
				},
				transcriber: {
					provider: 'deepgram',
					model: 'nova-3',
					language: 'en',
					stream: true,
					encoding: 'linear16',
					sampling_rate: 16000,
					endpointing: 250,
				},
				input: { provider: 'plivo', format: 'wav' },
				output: { provider: 'plivo', format: 'wav' },
			},
			task_config: { call_terminate: 90, hangup_after_silence: 10 },
		},
	],
	null,
	2,
);

const DEFAULT_AGENT_PROMPTS = JSON.stringify(
	{ task_1: { system_prompt: 'You are a helpful assistant. Keep replies short and friendly.' } },
	null,
	2,
);

export class Bolna implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Bolna',
		name: 'bolna',
		icon: { light: 'file:bolna-icon.svg', dark: 'file:bolna-icon.dark.svg' },
		group: ['transform'],
		version: 1,
		subtitle: '={{$parameter["resource"] + ": " + $parameter["operation"]}}',
		description: 'Interact with the Bolna Voice AI calling platform',
		defaults: { name: 'Bolna' },
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: 'bolnaApi', required: true }],
		properties: [
			{
				displayName: 'Resource',
				name: 'resource',
				type: 'options',
				noDataExpression: true,
				options: [
					{ name: 'Agent', value: 'agent' },
					{ name: 'Call', value: 'call' },
					{ name: 'Execution', value: 'execution' },
				],
				default: 'call',
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['call'] } },
				options: [
					{
						name: 'Create',
						value: 'create',
						description: 'Place an outbound call',
						action: 'Create a call',
					},
					{
						name: 'Stop',
						value: 'stop',
						description: 'Stop a queued or scheduled call',
						action: 'Stop a call',
					},
				],
				default: 'create',
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['execution'] } },
				options: [
					{
						name: 'Get',
						value: 'get',
						description: 'Get an execution by ID',
						action: 'Get an execution',
					},
					{
						name: 'Get Log',
						value: 'getLog',
						description: 'Get raw logs for an execution',
						action: 'Get an execution log',
					},
					{
						name: 'List',
						value: 'list',
						description: 'List executions for an agent',
						action: 'List executions',
					},
				],
				default: 'get',
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['agent'] } },
				options: [
					{
						name: 'Create',
						value: 'create',
						description: 'Create an agent',
						action: 'Create an agent',
					},
					{
						name: 'Delete',
						value: 'delete',
						description: 'Delete an agent',
						action: 'Delete an agent',
					},
					{ name: 'Get', value: 'get', description: 'Get an agent by ID', action: 'Get an agent' },
					{ name: 'List', value: 'list', description: 'List all agents', action: 'List agents' },
					{
						name: 'Stop Calls',
						value: 'stopCalls',
						description: 'Stop all queued calls for an agent',
						action: 'Stop calls for an agent',
					},
					{
						name: 'Update',
						value: 'update',
						description: 'Partially update an agent',
						action: 'Update an agent',
					},
				],
				default: 'list',
			},
			...callProperties(),
			...executionProperties(),
			...agentProperties(),
		],
		usableAsTool: true,
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const returnData: INodeExecutionData[] = [];

		for (let i = 0; i < items.length; i++) {
			const resource = this.getNodeParameter('resource', i) as string;
			const operation = this.getNodeParameter('operation', i) as string;

			try {
				if (resource === 'execution' && operation === 'list') {
					const results = await listExecutions(this, i);
					for (const entry of results) returnData.push({ json: entry, pairedItem: { item: i } });
					continue;
				}

				let request: RequestShape;
				if (resource === 'call') {
					request = buildCallRequest.call(this, i, operation);
				} else if (resource === 'agent') {
					request = buildAgentRequest.call(this, i, operation);
				} else if (resource === 'execution') {
					request = buildExecutionRequest.call(this, i, operation);
				} else {
					throw new NodeOperationError(this.getNode(), `Unknown resource: ${resource}`, {
						itemIndex: i,
					});
				}

				const responseData = await performRequest(this, request);
				pushResponse(returnData, responseData, i);
			} catch (error) {
				const errorDetails = formatBolnaError(error);
				if (this.continueOnFail()) {
					returnData.push({ json: errorDetails, pairedItem: { item: i } });
					continue;
				}
				if (error instanceof NodeOperationError) {
					throw new NodeOperationError(this.getNode(), error.message, { itemIndex: i });
				}
				throw new NodeApiError(this.getNode(), error as JsonObject, { itemIndex: i });
			}
		}

		return this.prepareOutputData(returnData);
	}
}

async function performRequest(context: IExecuteFunctions, request: RequestShape): Promise<unknown> {
	const requestOptions: IHttpRequestOptions = {
		method: request.method,
		url: `${API_BASE_URL}${request.endpoint}`,
		headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
		json: true,
	};

	if (request.body !== undefined && Object.keys(request.body).length > 0) {
		requestOptions.body = request.body;
	}

	return context.helpers.httpRequestWithAuthentication.call(context, 'bolnaApi', requestOptions);
}

function callProperties(): INodeProperties[] {
	return [
		{
			displayName: 'Agent ID',
			name: 'agentId',
			type: 'string',
			default: '',
			required: true,
			displayOptions: { show: { resource: ['call'], operation: ['create'] } },
			description: 'The Bolna agent that will place this call',
		},
		{
			displayName: 'Recipient Phone Number',
			name: 'recipientPhoneNumber',
			type: 'string',
			default: '',
			required: true,
			placeholder: '+919876543210',
			displayOptions: { show: { resource: ['call'], operation: ['create'] } },
			description: 'Phone number to call, in E.164 format',
		},
		{
			displayName: 'From Phone Number',
			name: 'fromPhoneNumber',
			type: 'string',
			default: '',
			placeholder: '+14155550100',
			displayOptions: { show: { resource: ['call'], operation: ['create'] } },
			description:
				"Number to call from, in E.164 format. Defaults to the account's number when left blank.",
		},
		{
			displayName: 'Scheduled At',
			name: 'scheduledAt',
			type: 'dateTime',
			default: '',
			displayOptions: { show: { resource: ['call'], operation: ['create'] } },
			description: 'Schedule the call for a future time instead of calling immediately',
		},
		{
			displayName: 'Bypass Call Guardrails',
			name: 'bypassCallGuardrails',
			type: 'boolean',
			default: false,
			displayOptions: { show: { resource: ['call'], operation: ['create'] } },
			description: "Whether to skip Bolna's allowed-calling-hours validation checks",
		},
		{
			displayName: 'Additional Fields',
			name: 'additionalFields',
			type: 'collection',
			placeholder: 'Add field',
			default: {},
			displayOptions: { show: { resource: ['call'], operation: ['create'] } },
			options: [
				{
					displayName: 'Agent Data (JSON)',
					name: 'agentData',
					type: 'json',
					default: '',
					description: 'Per-call overrides of the agent config, e.g. {"voice_id": "..."}',
				},
				{
					displayName: 'Retry Config (JSON)',
					name: 'retryConfig',
					type: 'json',
					default: '',
					description: 'Auto-retry configuration for this call',
				},
				{
					displayName: 'User Data (JSON)',
					name: 'userData',
					type: 'json',
					default: '',
					description: "Dynamic variables made available to the agent's prompt for this call",
				},
				rawBodyField,
			],
		},
		idField(
			'Execution ID',
			'executionId',
			['call'],
			['stop'],
			'ID of the call to stop. Only calls with status queued or scheduled can be stopped.',
		),
	];
}

function executionProperties(): INodeProperties[] {
	return [
		idField(
			'Execution ID',
			'executionId',
			['execution'],
			['get', 'getLog'],
			'The Bolna execution (call) ID',
		),
		{
			displayName: 'Agent ID',
			name: 'agentId',
			type: 'string',
			default: '',
			required: true,
			displayOptions: { show: { resource: ['execution'], operation: ['list'] } },
			description: 'List executions belonging to this agent',
		},
		{
			displayName: 'From',
			name: 'from',
			type: 'dateTime',
			default: '',
			required: true,
			displayOptions: { show: { resource: ['execution'], operation: ['list'] } },
			description: 'Start of the date range to fetch executions for (UTC)',
		},
		{
			displayName: 'To',
			name: 'to',
			type: 'dateTime',
			default: '',
			required: true,
			displayOptions: { show: { resource: ['execution'], operation: ['list'] } },
			description:
				'End of the date range (UTC). The range between From and To cannot exceed 7 days.',
		},
		{
			displayName: 'Return All',
			name: 'returnAll',
			type: 'boolean',
			default: false,
			displayOptions: { show: { resource: ['execution'], operation: ['list'] } },
			description: 'Whether to return all results or only up to a given limit',
		},
		{
			displayName: 'Limit',
			name: 'limit',
			type: 'number',
			typeOptions: { minValue: 1, maxValue: 50 },
			default: 50,
			displayOptions: {
				show: { resource: ['execution'], operation: ['list'], returnAll: [false] },
			},
			description: 'Max number of results to return',
		},
		{
			displayName: 'Filters',
			name: 'filters',
			type: 'collection',
			placeholder: 'Add filter',
			default: {},
			displayOptions: { show: { resource: ['execution'], operation: ['list'] } },
			options: [
				{
					displayName: 'Answered By Voice Mail',
					name: 'answeredByVoiceMail',
					type: 'boolean',
					default: false,
				},
				{ displayName: 'Batch ID', name: 'batchId', type: 'string', default: '' },
				{
					displayName: 'Call Type',
					name: 'callType',
					type: 'options',
					default: 'inbound',
					options: [
						{ name: 'Inbound', value: 'inbound' },
						{ name: 'Outbound', value: 'outbound' },
					],
				},
				{
					displayName: 'Provider',
					name: 'provider',
					type: 'options',
					default: 'plivo',
					options: [
						{ name: 'Plivo', value: 'plivo' },
						{ name: 'Twilio', value: 'twilio' },
						{ name: 'Websocket', value: 'websocket' },
						{ name: 'Web Call', value: 'web-call' },
					],
				},
				{
					displayName: 'Status',
					name: 'status',
					type: 'options',
					default: '',
					options: EXECUTION_STATUS_OPTIONS,
				},
			],
		},
	];
}

function agentProperties(): INodeProperties[] {
	return [
		{
			displayName: 'Agent Name',
			name: 'agentName',
			type: 'string',
			default: '',
			required: true,
			displayOptions: { show: { resource: ['agent'], operation: ['create'] } },
			description: 'Name of the agent',
		},
		{
			displayName: 'Agent Welcome Message',
			name: 'agentWelcomeMessage',
			type: 'string',
			default: '',
			displayOptions: { show: { resource: ['agent'], operation: ['create'] } },
			description: 'Opening message the agent speaks at the start of the call',
		},
		{
			displayName: 'Webhook URL',
			name: 'webhookUrl',
			type: 'string',
			default: '',
			displayOptions: { show: { resource: ['agent'], operation: ['create'] } },
			description:
				'URL Bolna POSTs execution-status updates to. Point this at a Bolna Trigger node webhook URL to receive them in n8n.',
		},
		{
			displayName: 'Agent Type',
			name: 'agentType',
			type: 'options',
			options: [{ name: 'Other', value: 'other' }],
			default: 'other',
			displayOptions: { show: { resource: ['agent'], operation: ['create'] } },
			description:
				"Agent type classification as documented by Bolna. 'Other' is currently the only value Bolna's docs confirm.",
		},
		{
			displayName: 'Tasks (JSON)',
			name: 'tasks',
			type: 'json',
			default: DEFAULT_TASKS,
			required: true,
			displayOptions: { show: { resource: ['agent'], operation: ['create'] } },
			description:
				'Array of task objects (LLM, transcriber, synthesizer, and toolchain configuration). The default value is a working single-task conversation agent using OpenAI, Deepgram, and ElevenLabs.',
		},
		{
			displayName: 'Agent Prompts (JSON)',
			name: 'agentPrompts',
			type: 'json',
			default: DEFAULT_AGENT_PROMPTS,
			required: true,
			displayOptions: { show: { resource: ['agent'], operation: ['create'] } },
			description:
				'Prompts keyed by task identifier (task_1, task_2, ...), matching the Tasks array above',
		},
		{
			...rawBodyField,
			displayOptions: { show: { resource: ['agent'], operation: ['create'] } },
		},
		idField('Agent ID', 'agentId', ['agent'], ['get', 'update', 'delete', 'stopCalls']),
		{
			displayName: 'Update Fields',
			name: 'updateFields',
			type: 'collection',
			placeholder: 'Add field',
			default: {},
			displayOptions: { show: { resource: ['agent'], operation: ['update'] } },
			description:
				'Only these attributes are patchable on Bolna agents; other fields require Delete + Create',
			options: [
				{ displayName: 'Agent Name', name: 'agentName', type: 'string', default: '' },
				{ displayName: 'Agent Prompts (JSON)', name: 'agentPrompts', type: 'json', default: '' },
				{
					displayName: 'Agent Welcome Message',
					name: 'agentWelcomeMessage',
					type: 'string',
					default: '',
				},
				{
					displayName: 'Calling Guardrails (JSON)',
					name: 'callingGuardrails',
					type: 'json',
					default: '',
				},
				{
					displayName: 'Ingest Source Config (JSON)',
					name: 'ingestSourceConfig',
					type: 'json',
					default: '',
				},
				{ displayName: 'Synthesizer (JSON)', name: 'synthesizer', type: 'json', default: '' },
				{
					displayName: 'Telephony Provider',
					name: 'telephonyProvider',
					type: 'string',
					default: '',
				},
				{ displayName: 'Webhook URL', name: 'webhookUrl', type: 'string', default: '' },
				rawBodyField,
			],
		},
	];
}

function idField(
	displayName: string,
	name: string,
	resources: string[],
	operations: string[],
	description?: string,
): INodeProperties {
	return {
		displayName,
		name,
		type: 'string',
		default: '',
		required: true,
		displayOptions: { show: { resource: resources, operation: operations } },
		description: description ?? `The Bolna ${displayName.toLowerCase()}`,
	};
}

export function buildCallRequest(
	this: IExecuteFunctions,
	i: number,
	operation: string,
): RequestShape {
	if (operation === 'create') {
		const body: IDataObject = {
			agent_id: this.getNodeParameter('agentId', i) as string,
			recipient_phone_number: this.getNodeParameter('recipientPhoneNumber', i) as string,
		};
		addIfSet(body, 'from_phone_number', this.getNodeParameter('fromPhoneNumber', i, '') as string);
		addIfSet(body, 'scheduled_at', this.getNodeParameter('scheduledAt', i, '') as string);

		const bypass = this.getNodeParameter('bypassCallGuardrails', i, false) as boolean;
		if (bypass) body.bypass_call_guardrails = true;

		const additionalFields = this.getNodeParameter('additionalFields', i, {}) as IDataObject;
		if (additionalFields.userData)
			body.user_data = parseJsonParameter(
				this,
				additionalFields.userData,
				'User Data',
			) as IDataObject[string];
		if (additionalFields.agentData)
			body.agent_data = parseJsonParameter(
				this,
				additionalFields.agentData,
				'Agent Data',
			) as IDataObject[string];
		if (additionalFields.retryConfig)
			body.retry_config = parseJsonParameter(
				this,
				additionalFields.retryConfig,
				'Retry Config',
			) as IDataObject[string];

		return {
			method: 'POST',
			endpoint: '/call',
			body: mergeRawBody(this, body, additionalFields.rawBody),
		};
	}

	if (operation === 'stop') {
		return {
			method: 'POST',
			endpoint: `/call/${this.getNodeParameter('executionId', i) as string}/stop`,
		};
	}

	throw new NodeOperationError(this.getNode(), `Unknown call operation: ${operation}`);
}

export function buildExecutionRequest(
	this: IExecuteFunctions,
	i: number,
	operation: string,
): RequestShape {
	if (operation === 'get') {
		return {
			method: 'GET',
			endpoint: `/executions/${this.getNodeParameter('executionId', i) as string}`,
		};
	}

	if (operation === 'getLog') {
		return {
			method: 'GET',
			endpoint: `/executions/${this.getNodeParameter('executionId', i) as string}/log`,
		};
	}

	throw new NodeOperationError(this.getNode(), `Unknown execution operation: ${operation}`);
}

export async function listExecutions(
	context: IExecuteFunctions,
	i: number,
): Promise<IDataObject[]> {
	const agentId = context.getNodeParameter('agentId', i) as string;
	const from = context.getNodeParameter('from', i) as string;
	const to = context.getNodeParameter('to', i) as string;
	const returnAll = context.getNodeParameter('returnAll', i, false) as boolean;
	const limit = context.getNodeParameter('limit', i, 50) as number;
	const filters = context.getNodeParameter('filters', i, {}) as IDataObject;

	const fetchPage = async (pageNumber: number, pageSize: number) => {
		const qs: IDataObject = { from, to, page_number: pageNumber, page_size: pageSize };
		addIfSet(qs, 'status', filters.status);
		addIfSet(qs, 'call_type', filters.callType);
		addIfSet(qs, 'provider', filters.provider);
		if (filters.answeredByVoiceMail !== undefined)
			qs.answered_by_voice_mail = filters.answeredByVoiceMail;
		addIfSet(qs, 'batch_id', filters.batchId);

		const response = (await context.helpers.httpRequestWithAuthentication.call(
			context,
			'bolnaApi',
			{
				method: 'GET',
				url: `${API_BASE_URL}/v2/agent/${agentId}/executions`,
				qs,
				json: true,
			},
		)) as { data: IDataObject[]; has_more: boolean };

		return { data: response.data ?? [], has_more: response.has_more ?? false };
	};

	if (!returnAll) {
		const page = await fetchPage(1, limit);
		return page.data;
	}

	const results: IDataObject[] = [];
	let pageNumber = 1;
	let hasMore = true;
	while (hasMore && pageNumber <= 50) {
		const page = await fetchPage(pageNumber, 50);
		results.push(...page.data);
		hasMore = page.has_more;
		pageNumber += 1;
	}
	return results;
}

export function buildAgentRequest(
	this: IExecuteFunctions,
	i: number,
	operation: string,
): RequestShape {
	if (operation === 'create') {
		const agentConfig: IDataObject = {
			agent_name: this.getNodeParameter('agentName', i) as string,
			tasks: parseJsonParameter(
				this,
				this.getNodeParameter('tasks', i) as string,
				'Tasks',
			) as IDataObject[string],
		};
		mergeKnownFields(
			this,
			agentConfig,
			{
				agentWelcomeMessage: this.getNodeParameter('agentWelcomeMessage', i, '') as string,
				webhookUrl: this.getNodeParameter('webhookUrl', i, '') as string,
				agentType: this.getNodeParameter('agentType', i, '') as string,
			},
			['agentWelcomeMessage', 'webhookUrl', 'agentType'],
			{
				agentWelcomeMessage: 'agent_welcome_message',
				webhookUrl: 'webhook_url',
				agentType: 'agent_type',
			},
		);

		const body: IDataObject = {
			agent_config: agentConfig,
			agent_prompts: parseJsonParameter(
				this,
				this.getNodeParameter('agentPrompts', i) as string,
				'Agent Prompts',
			) as IDataObject[string],
		};

		return {
			method: 'POST',
			endpoint: '/v2/agent',
			body: mergeRawBody(this, body, this.getNodeParameter('rawBody', i, '') as string),
		};
	}

	if (operation === 'get') {
		return {
			method: 'GET',
			endpoint: `/v2/agent/${this.getNodeParameter('agentId', i) as string}`,
		};
	}

	if (operation === 'list') {
		return { method: 'GET', endpoint: '/v2/agent/all' };
	}

	if (operation === 'update') {
		const agentId = this.getNodeParameter('agentId', i) as string;
		const updateFields = this.getNodeParameter('updateFields', i, {}) as IDataObject;

		const agentConfig: IDataObject = {};
		mergeKnownFields(
			this,
			agentConfig,
			updateFields,
			[
				'agentName',
				'agentWelcomeMessage',
				'webhookUrl',
				'synthesizer',
				'ingestSourceConfig',
				'telephonyProvider',
				'callingGuardrails',
			],
			{
				agentName: 'agent_name',
				agentWelcomeMessage: 'agent_welcome_message',
				webhookUrl: 'webhook_url',
				ingestSourceConfig: 'ingest_source_config',
				telephonyProvider: 'telephony_provider',
				callingGuardrails: 'calling_guardrails',
			},
		);

		const body: IDataObject = {};
		if (Object.keys(agentConfig).length > 0) body.agent_config = agentConfig;
		if (updateFields.agentPrompts) {
			body.agent_prompts = parseJsonParameter(
				this,
				updateFields.agentPrompts,
				'Agent Prompts',
			) as IDataObject[string];
		}

		return {
			method: 'PATCH',
			endpoint: `/v2/agent/${agentId}`,
			body: mergeRawBody(this, body, updateFields.rawBody),
		};
	}

	if (operation === 'delete') {
		return {
			method: 'DELETE',
			endpoint: `/v2/agent/${this.getNodeParameter('agentId', i) as string}`,
		};
	}

	if (operation === 'stopCalls') {
		return {
			method: 'POST',
			endpoint: `/v2/agent/${this.getNodeParameter('agentId', i) as string}/stop`,
		};
	}

	throw new NodeOperationError(this.getNode(), `Unknown agent operation: ${operation}`);
}

const JSON_FIELDS = ['synthesizer', 'ingestSourceConfig', 'callingGuardrails'];

export function mergeKnownFields(
	context: IExecuteFunctions,
	target: IDataObject,
	source: IDataObject,
	keys: string[],
	rename: Record<string, string> = {},
): void {
	for (const key of keys) {
		const value = source[key];
		if (value === undefined || value === null || value === '') continue;
		const targetKey = rename[key] ?? key;
		target[targetKey] =
			typeof value === 'string' && JSON_FIELDS.includes(key)
				? (parseJsonParameter(context, value, key) as IDataObject[string])
				: value;
	}
}

export function mergeRawBody(
	context: IExecuteFunctions,
	body: IDataObject,
	rawBody: unknown,
): IDataObject {
	if (!rawBody) return body;
	const parsed = parseJsonParameter(context, rawBody, 'Advanced Raw Body');
	if (!isDataObject(parsed)) {
		throw new NodeOperationError(context.getNode(), 'Advanced Raw Body must be a JSON object');
	}
	return { ...body, ...parsed };
}

export function parseJsonParameter(
	context: IExecuteFunctions,
	value: unknown,
	label: string,
): unknown {
	if (value === undefined || value === null || value === '') return undefined;
	if (typeof value !== 'string') return value;
	try {
		return JSON.parse(value);
	} catch (error) {
		throw new NodeOperationError(
			context.getNode(),
			`${label} contains invalid JSON: ${(error as Error).message}`,
		);
	}
}

export function addIfSet(body: IDataObject, key: string, value: unknown): void {
	if (value === undefined || value === null || value === '') return;
	body[key] = value as IDataObject[string];
}

function isDataObject(value: unknown): value is IDataObject {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function pushResponse(
	returnData: INodeExecutionData[],
	responseData: unknown,
	itemIndex: number,
): void {
	const pairedItem = { item: itemIndex };
	if (Array.isArray(responseData)) {
		for (const entry of responseData as IDataObject[]) {
			returnData.push({ json: entry, pairedItem });
		}
	} else if (responseData && isDataObject(responseData)) {
		returnData.push({ json: responseData, pairedItem });
	} else if (responseData !== undefined && responseData !== null) {
		returnData.push({ json: { data: responseData as string | number | boolean }, pairedItem });
	} else {
		returnData.push({ json: { success: true }, pairedItem });
	}
}

export function formatBolnaError(error: unknown): IDataObject {
	const maybeError = error as {
		message?: string;
		statusCode?: number;
		status?: number;
		response?: { statusCode?: number; status?: number; body?: unknown; data?: unknown };
	};

	const responseBody = maybeError.response?.body ?? maybeError.response?.data;
	const body = typeof responseBody === 'string' ? safeJson(responseBody) : responseBody;
	const message =
		(isDataObject(body) && typeof body.message === 'string' ? body.message : undefined) ??
		maybeError.message ??
		'Bolna request failed';
	const statusCode =
		maybeError.statusCode ??
		maybeError.status ??
		maybeError.response?.statusCode ??
		maybeError.response?.status;

	return { error: true, message, statusCode, details: body as IDataObject[string] };
}

function safeJson(value: string): unknown {
	try {
		return JSON.parse(value);
	} catch {
		return value;
	}
}
