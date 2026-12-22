output "function_url" {
  value       = aws_lambda_function_url.webhooks.function_url
  description = "Lambda function URL, the origin of the stable webhook domain."
}

output "queue_url" {
  value       = aws_sqs_queue.main.url
  description = "WEBHOOK_QUEUE_URL of the worker."
}

output "consume_policy_arn" {
  value       = aws_iam_policy.consume.arn
  description = "Policy of the worker identity (already attached to the worker user)."
}

output "worker_access_key_id" {
  value       = aws_iam_access_key.worker.id
  description = "AWS_ACCESS_KEY_ID of the worker."
}

output "worker_secret_access_key" {
  value       = aws_iam_access_key.worker.secret
  sensitive   = true
  description = "AWS_SECRET_ACCESS_KEY of the worker. It lands in the state: keep the bucket private."
}
