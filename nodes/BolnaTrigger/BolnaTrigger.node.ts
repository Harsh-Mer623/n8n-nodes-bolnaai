import {
	IDataObject,
	IWebhookFunctions,
	INodeType,
	INodeTypeDescription,
	IWebhookResponseData,
	NodeConnectionTypes,
} from 'n8n-workflow';

const executionStatusOptions = [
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

export class BolnaTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Bolna Trigger',
		name: 'bolnaTrigger',
		icon: { light: 'file:bolna-icon.svg', dark: 'file:bolna-icon.dark.svg' },
		group: ['trigger'],
		version: 1,
		subtitle:
			'={{$parameter["statusFilter"].length ? $parameter["statusFilter"].join(", ") : "All statuses"}}',
		description: 'Starts the workflow when Bolna sends a call execution-status webhook',
		defaults: { name: 'Bolna Trigger' },
		inputs: [],
		outputs: [NodeConnectionTypes.Main],
		webhooks: [
			{
				name: 'default',
				httpMethod: 'POST',
				responseMode: 'onReceived',
				path: 'bolna',
			},
		],
		properties: [
			{
				displayName: 'Setup Note',
				name: 'setupNote',
				type: 'notice',
				default: '',
				description:
					"Bolna has no webhook-registration API. Copy this node's Production (or Test) webhook URL and paste it into the target Agent's Webhook URL field, using this package's Agent node or the Bolna dashboard's Analytics tab. Verify incoming requests using the Shared Secret Header option below. For additional hardening, Bolna also publishes a webhook source IP in their dashboard under Analytics settings that you can optionally whitelist.",
			},
			{
				displayName: 'Filter by Status',
				name: 'statusFilter',
				type: 'multiOptions',
				options: executionStatusOptions,
				default: [],
				description:
					'Only trigger for these execution statuses. Leave empty to receive every status Bolna sends.',
			},
			{
				displayName: 'Verify Shared Secret Header',
				name: 'verifySecret',
				type: 'boolean',
				default: false,
				description:
					'Whether to compare a shared secret header before accepting the webhook. Bolna does not document a signed-webhook/HMAC scheme, so this is a manually agreed header value only, not cryptographic signature verification.',
			},
			{
				displayName: 'Header Name',
				name: 'headerName',
				type: 'string',
				default: 'x-bolna-secret',
				displayOptions: { show: { verifySecret: [true] } },
				description: 'Name of the HTTP header carrying the shared secret',
			},
			{
				displayName: 'Expected Value',
				name: 'headerValue',
				type: 'string',
				typeOptions: { password: true },
				default: '',
				displayOptions: { show: { verifySecret: [true] } },
				description: 'Expected value of the secret header',
			},
		],
		usableAsTool: true,
	};

	webhookMethods = {
		default: {
			async checkExists(): Promise<boolean> {
				return true;
			},
			async create(): Promise<boolean> {
				return true;
			},
			async delete(): Promise<boolean> {
				return true;
			},
		},
	};

	async webhook(this: IWebhookFunctions): Promise<IWebhookResponseData> {
		const req = this.getRequestObject();
		const res = this.getResponseObject();

		const verifySecret = this.getNodeParameter('verifySecret', false) as boolean;
		if (verifySecret) {
			const headerName = (
				this.getNodeParameter('headerName', 'x-bolna-secret') as string
			).toLowerCase();
			const expected = this.getNodeParameter('headerValue', '') as string;
			const actual = req.headers[headerName] as string | string[] | undefined;
			const matches = Array.isArray(actual) ? actual.includes(expected) : actual === expected;
			if (!actual || !matches) {
				res.status(401).json({ error: 'Unauthorized' });
				return { workflowData: [] };
			}
		}

		const body = req.body as IDataObject;
		const statusFilter = this.getNodeParameter('statusFilter', []) as string[];
		const status = typeof body.status === 'string' ? body.status : undefined;

		if (statusFilter.length > 0 && status && !statusFilter.includes(status)) {
			res.status(200).json({ received: true });
			return { workflowData: [] };
		}

		res.status(200).json({ received: true });

		return { workflowData: [[{ json: body }]] };
	}
}
