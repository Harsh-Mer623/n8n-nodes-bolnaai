import { ICredentialTestRequest, ICredentialType, INodeProperties } from 'n8n-workflow';

export class BolnaApi implements ICredentialType {
	name = 'bolnaApi';
	displayName = 'Bolna API';
	icon = 'file:bolna-icon.svg' as const;
	documentationUrl = 'https://www.bolna.ai/docs/api-reference/introduction';
	authenticate = {
		type: 'generic' as const,
		properties: {
			headers: {
				Authorization: '=Bearer {{$credentials.apiKey}}',
			},
		},
	};
	test: ICredentialTestRequest = {
		request: {
			method: 'GET',
			url: 'https://api.bolna.ai/v2/agent/all',
		},
	};

	properties: INodeProperties[] = [
		{
			displayName: 'API Key',
			name: 'apiKey',
			type: 'string',
			typeOptions: { password: true },
			default: '',
			description:
				'Bolna API key from your dashboard, used as a Bearer token. Subaccount keys (starting with sa-) work the same way.',
		},
	];
}
