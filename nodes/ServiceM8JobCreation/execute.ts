/**
 * Execute Method
 * Main execution logic for the ServiceM8 Smart Job Creation node
 */

import type { IExecuteFunctions, INodeExecutionData, IDataObject } from 'n8n-workflow';
import { NodeApiError, NodeOperationError } from 'n8n-workflow';
import { executeJobCreation, executeJobUpdate } from './operations';
import { createEmptyExecutionResult, createEmptyUpdateResult } from './types';

function toNodeError(context: IExecuteFunctions, error: unknown, itemIndex: number): NodeApiError | NodeOperationError {
	if (error instanceof NodeApiError || error instanceof NodeOperationError) {
		if (error.context && error.context.itemIndex === undefined) error.context.itemIndex = itemIndex;
		return error;
	}
	return new NodeOperationError(context.getNode(), error as Error, { itemIndex });
}

export async function execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
	const items = this.getInputData();
	const returnData: INodeExecutionData[] = [];

	for (let i = 0; i < items.length; i++) {
		let operation = 'create';
		try {
			operation = this.getNodeParameter('operation', i) as string;

			const result =
				operation === 'update'
					? ((await executeJobUpdate(this, i)) as unknown as IDataObject)
					: ((await executeJobCreation(this, i)) as unknown as IDataObject);

			returnData.push({ json: result, pairedItem: { item: i } });
		} catch (error) {
			const nodeError = toNodeError(this, error, i);

			if (!this.continueOnFail()) {
				throw nodeError;
			}

			// Keep the usual output shape so downstream expressions still resolve,
			// and attach the error to the item so "Continue (using error output)"
			// sends it down the error branch.
			const base = operation === 'update' ? createEmptyUpdateResult() : createEmptyExecutionResult();
			returnData.push({
				json: {
					...(base as unknown as IDataObject),
					error: nodeError.message,
					errorDetails: {
						description: nodeError.description ?? '',
						httpCode: (nodeError as NodeApiError).httpCode ?? '',
					},
				},
				error: nodeError,
				pairedItem: { item: i },
			});
		}
	}

	return [returnData];
}
