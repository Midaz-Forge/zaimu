# Account-wide: one OIDC provider per AWS account and one state bucket per Cloudflare account, shared by every repository.
import {
  for_each = var.adopt_account ? toset(["github"]) : toset([])
  to       = aws_iam_openid_connect_provider.github
  id       = "arn:aws:iam::${local.account_id}:oidc-provider/token.actions.githubusercontent.com"
}

resource "aws_iam_openid_connect_provider" "github" {
  url            = "https://token.actions.githubusercontent.com"
  client_id_list = ["sts.amazonaws.com"]

  lifecycle {
    prevent_destroy = true
    # Tags belong to whichever repository created it, and the default tags above must not rewrite a shared object.
    ignore_changes = [tags, tags_all]
  }
}

# GitHub's own `sub` prefix: repositories on immutable subjects append numeric IDs (`repo:owner@1/name@2`), so never build it by hand.
data "github_rest_api" "oidc_subject" {
  endpoint = "repos/${local.repo}/actions/oidc/customization/sub"
}

data "aws_iam_policy_document" "trust" {
  statement {
    actions = ["sts:AssumeRoleWithWebIdentity"]
    principals {
      type        = "Federated"
      identifiers = [aws_iam_openid_connect_provider.github.arn]
    }
    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:aud"
      values   = ["sts.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:sub"
      values   = [for env in local.environments : "${jsondecode(data.github_rest_api.oidc_subject.body).sub_claim_prefix}:environment:${env}"]
    }
  }
}

resource "aws_iam_role" "infra" {
  name               = "${var.name_prefix}-infra"
  assume_role_policy = data.aws_iam_policy_document.trust.json
}

# Least privilege: only the services and `zaimu-*` names that modules/webhook-edge manages (the worker is `zaimu-<env>-worker`).
data "aws_iam_policy_document" "infra" {
  statement {
    actions   = ["sqs:*"]
    resources = ["arn:aws:sqs:*:${local.account_id}:${var.name_prefix}-*"]
  }
  statement {
    actions   = ["lambda:*"]
    resources = ["arn:aws:lambda:*:${local.account_id}:function:${var.name_prefix}-*"]
  }
  statement {
    actions = [
      "iam:CreateRole", "iam:DeleteRole", "iam:GetRole", "iam:UpdateRole", "iam:TagRole", "iam:UntagRole",
      "iam:PassRole", "iam:ListRolePolicies", "iam:ListAttachedRolePolicies", "iam:ListInstanceProfilesForRole",
      "iam:PutRolePolicy", "iam:GetRolePolicy", "iam:DeleteRolePolicy",
      "iam:AttachRolePolicy", "iam:DetachRolePolicy", "iam:UpdateAssumeRolePolicy",
    ]
    resources = [
      "arn:aws:iam::${local.account_id}:role/${var.name_prefix}-webhooks",
      "arn:aws:iam::${local.account_id}:role/${var.name_prefix}-*-webhooks",
    ]
  }
  statement {
    actions = [
      "iam:CreateUser", "iam:DeleteUser", "iam:GetUser", "iam:UpdateUser", "iam:TagUser", "iam:UntagUser", "iam:ListUserTags",
      "iam:ListUserPolicies", "iam:ListAttachedUserPolicies", "iam:ListGroupsForUser",
      "iam:AttachUserPolicy", "iam:DetachUserPolicy",
      "iam:CreateAccessKey", "iam:DeleteAccessKey", "iam:ListAccessKeys", "iam:UpdateAccessKey", "iam:GetAccessKeyLastUsed",
    ]
    resources = [
      "arn:aws:iam::${local.account_id}:user/${var.name_prefix}-worker",
      "arn:aws:iam::${local.account_id}:user/${var.name_prefix}-*-worker",
    ]
  }
  statement {
    actions = [
      "iam:CreatePolicy", "iam:DeletePolicy", "iam:GetPolicy", "iam:GetPolicyVersion", "iam:ListPolicyVersions",
      "iam:CreatePolicyVersion", "iam:DeletePolicyVersion", "iam:TagPolicy", "iam:UntagPolicy",
    ]
    resources = ["arn:aws:iam::${local.account_id}:policy/${var.name_prefix}-*"]
  }
  statement {
    actions   = ["logs:*"]
    resources = ["arn:aws:logs:*:${local.account_id}:log-group:/aws/lambda/${var.name_prefix}-*"]
  }
  statement {
    actions   = ["logs:DescribeLogGroups", "logs:ListTagsForResource", "logs:ListTagsLogGroup"]
    resources = ["*"]
  }
  statement {
    actions   = ["cloudwatch:*Alarm*", "cloudwatch:ListTagsForResource", "cloudwatch:TagResource", "cloudwatch:UntagResource"]
    resources = ["arn:aws:cloudwatch:*:${local.account_id}:alarm:${var.name_prefix}-*"]
  }
}

resource "aws_iam_role_policy" "infra" {
  name   = "infra"
  role   = aws_iam_role.infra.id
  policy = data.aws_iam_policy_document.infra.json
}
