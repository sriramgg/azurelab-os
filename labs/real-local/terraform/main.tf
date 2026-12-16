terraform {
  required_version = ">= 1.4"
}

variable "environment" {
  type    = string
  default = "learning"
}

resource "terraform_data" "vnet_model" {
  input = {
    name          = "vnet-learning"
    address_space = "10.50.0.0/16"
    environment   = var.environment
  }
}

resource "terraform_data" "subnet_model" {
  input = {
    name    = "snet-app"
    parent  = terraform_data.vnet_model.output.name
    prefix  = "10.50.1.0/24"
  }
}

output "resource_model" {
  value = terraform_data.subnet_model.output
}
