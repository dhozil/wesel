/**
 * Build the fee envelope for a GenLayer write.
 *
 * Studio rejects a write without explicit fees ("fees are required on this
 * chain"). A generic estimateTransactionFees({}) is enough for deployment,
 * but a write needs the calldata-aware estimator: the execution budget and
 * message fees depend on the method and its arguments.
 */
export async function writeFees(client, { account, address, functionName, args = [], value }) {
  const estimate = await client.estimateTransactionFeesForWrite({
    account,
    address,
    functionName,
    args,
    ...(value === undefined ? {} : { value }),
  })
  return {
    distribution: estimate.distribution,
    messageAllocations: estimate.messageAllocations,
    feeValue: estimate.feeValue,
  }
}
