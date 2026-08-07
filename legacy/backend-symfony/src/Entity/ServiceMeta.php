<?php

namespace App\Entity;

use App\Repository\ServiceMetaRepository;
use Doctrine\ORM\Mapping as ORM;

/**
 * Un singur rând per tenant (id = 'meta') cu configurația service-ului:
 * VEHICLES, PARAMS, PROG, SIDC. Upsert, exact ca gum_meta din Supabase.
 */
#[ORM\Entity(repositoryClass: ServiceMetaRepository::class)]
#[ORM\Table(name: 'gum_meta')]
class ServiceMeta
{
    /** Cheie compusă logic: constant 'meta', unic per tenant. */
    #[ORM\Id]
    #[ORM\Column(length: 32)]
    private string $id = 'meta';

    #[ORM\Id]
    #[ORM\ManyToOne(targetEntity: Tenant::class)]
    #[ORM\JoinColumn(nullable: false)]
    private Tenant $tenant;

    /** { VEHICLES, PARAMS, PROG, SIDC } */
    #[ORM\Column(type: 'json')]
    private array $data = [];

    #[ORM\Column(type: 'datetimetz_immutable')]
    private \DateTimeImmutable $updatedAt;

    public function __construct(Tenant $tenant)
    {
        $this->tenant = $tenant;
        $this->updatedAt = new \DateTimeImmutable();
    }

    public function getId(): string { return $this->id; }
    public function getTenant(): Tenant { return $this->tenant; }
    public function getData(): array { return $this->data; }

    public function apply(array $data): self
    {
        $this->data = $data;
        $this->updatedAt = new \DateTimeImmutable();
        return $this;
    }

    public function getUpdatedAt(): \DateTimeImmutable { return $this->updatedAt; }
}
