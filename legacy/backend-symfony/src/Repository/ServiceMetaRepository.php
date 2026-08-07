<?php

namespace App\Repository;

use App\Entity\ServiceMeta;
use App\Entity\Tenant;
use Doctrine\Bundle\DoctrineBundle\Repository\ServiceEntityRepository;
use Doctrine\Persistence\ManagerRegistry;

class ServiceMetaRepository extends ServiceEntityRepository
{
    public function __construct(ManagerRegistry $registry)
    {
        parent::__construct($registry, ServiceMeta::class);
    }

    public function findForTenant(Tenant $t): ?ServiceMeta
    {
        return $this->findOneBy(['tenant' => $t, 'id' => 'meta']);
    }
}
