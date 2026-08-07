<?php

namespace App\Entity;

use App\Repository\TireSetRepository;
use Doctrine\ORM\Mapping as ORM;

/**
 * Un set sezonier de 4 anvelope legat de o mașină. Payload-ul complet (obiectul
 * `set` din frontend) trăiește în JSONB; coloanele-cheie sunt promovate pentru
 * interogare și pentru impunerea invariantelor de status.
 */
#[ORM\Entity(repositoryClass: TireSetRepository::class)]
#[ORM\Table(name: 'gum_sets')]
#[ORM\Index(name: 'idx_tenant_plate', columns: ['tenant_id', 'plate'])]
class TireSet
{
    public const STORED = 'STORED';
    public const RESERVED = 'RESERVED';
    public const PICKED = 'PICKED';
    public const DELIVERED = 'DELIVERED';

    /** = setId din frontend (string, nu auto-generat). */
    #[ORM\Id]
    #[ORM\Column(length: 64)]
    private string $id;

    #[ORM\ManyToOne(targetEntity: Tenant::class)]
    #[ORM\JoinColumn(nullable: false)]
    private Tenant $tenant;

    #[ORM\Column(length: 16, nullable: true)]
    private ?string $plate = null;

    #[ORM\Column(length: 16, nullable: true)]
    private ?string $status = null;

    /** Obiectul `set` complet, exact cum îl trimite frontend-ul. */
    #[ORM\Column(type: 'json')]
    private array $data = [];

    #[ORM\Column(type: 'datetimetz_immutable')]
    private \DateTimeImmutable $updatedAt;

    public function __construct(string $id, Tenant $tenant)
    {
        $this->id = $id;
        $this->tenant = $tenant;
        $this->updatedAt = new \DateTimeImmutable();
    }

    public function getId(): string { return $this->id; }
    public function getTenant(): Tenant { return $this->tenant; }

    public function getPlate(): ?string { return $this->plate; }
    public function getStatus(): ?string { return $this->status; }
    public function getData(): array { return $this->data; }

    /** Sincronizează payload-ul + promovează coloanele-cheie. */
    public function apply(array $data): self
    {
        $this->data = $data;
        $this->plate = $data['plate'] ?? $data['nr'] ?? $this->plate;
        $this->status = $data['status'] ?? $this->status;
        $this->updatedAt = new \DateTimeImmutable();
        return $this;
    }

    public function getUpdatedAt(): \DateTimeImmutable { return $this->updatedAt; }
}
